/**
 * Act-as-user test for Senku + per-agent folders, against the real model.
 * Usage: node scripts/senku-user-test.mjs   (app must be on :8081)
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const key = fs.readFileSync(path.join(root, '.env.testing'), 'utf8')
  .split(/\r?\n/).find((l) => l.startsWith('NVIDIA_API_KEY='))
  ?.slice('NVIDIA_API_KEY='.length).trim();
if (!key) { console.error('No NVIDIA_API_KEY in .env.testing'); process.exit(2); }

const outDir = path.join(os.tmpdir(), 'smar-senku-user');
fs.mkdirSync(outDir, { recursive: true });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, accept',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '600',
};
const proxy = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS).end(); return; }
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) { res.writeHead(404, CORS).end('not found'); return; }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    try {
      const up = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: req.headers.authorization ?? `Bearer ${key}`, Accept: req.headers.accept ?? 'application/json' },
        body: Buffer.concat(chunks),
      });
      res.writeHead(up.status, { ...CORS, 'Content-Type': up.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-cache' });
      if (!up.body) { res.end(await up.text()); return; }
      const reader = up.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(Buffer.from(value)); }
      res.end();
    } catch (e) { res.writeHead(502, CORS).end(JSON.stringify({ error: { message: e.message } })); }
  });
});
await new Promise((r) => proxy.listen(4174, r));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });

const shot = (n) => page.screenshot({ path: path.join(outDir, `${n}.png`) });
const bodyText = () => page.evaluate(() => document.body.innerText);
const waitIdle = () => page.waitForFunction(
  () => !document.body.innerText.includes('Thinking') && !document.body.innerText.includes('Replying…'),
  undefined, { timeout: 180000 },
);
async function ask(text) {
  await page.getByLabel('Message', { exact: true }).fill(text);
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await page.waitForTimeout(600);
}
const tailAfter = (t, marker) => { const i = t.lastIndexOf(marker); return i >= 0 ? t.slice(i) : t.slice(-1200); };

try {
  await page.goto('http://localhost:8081', { waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(900);

  // Configure provider exactly like a user (Settings > API keys > NVIDIA NIM)
  await page.getByRole('tab').filter({ hasText: 'Settings' }).first().click();
  await page.waitForTimeout(500);
  await page.getByText('API keys', { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByText('NVIDIA NIM', { exact: true }).last().click();
  await page.waitForTimeout(500);
  await page.getByLabel('API key').fill(key);
  await page.getByText('Save key', { exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByLabel('Close sheet').click();
  await page.getByText('Endpoint', { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByPlaceholder('https://integrate.api.nvidia.com/v1').fill('http://localhost:4174/v1');
  await page.getByText('Save endpoint', { exact: true }).click();
  await page.waitForTimeout(500);
  console.log('model-defaulted:', (await bodyText()).includes('nvidia/nemotron-3.5-super-vl-120b-a12b'));

  // --- 1. Senku answers folder/capability question
  await page.getByRole('tab').filter({ hasText: 'Chats' }).first().click();
  await page.waitForTimeout(500);
  await page.getByLabel('Open Senku').click();
  await page.waitForTimeout(500);
  const q1 = 'Hello Senku. What folders exist in my workspace, and what can each agent do? Answer from your tools, briefly.';
  await ask(q1);
  await shot('01-senku-folders');
  const t1 = tailAfter(await bodyText(), q1);
  console.log('senku-folder-answer:', JSON.stringify(t1.slice(0, 700)));
  console.log('mentions-general:', /general\//i.test(t1), '| mentions-own-folder:', /own folder|confined|inside.*folder/i.test(t1));

  // --- 2. Senku builds an agent (draft -> approve)
  const q2 = 'Build me a Budget Tracker agent that watches my spending and warns me before I overspend. Use draft_agent.';
  await ask(q2);
  await shot('02-senku-draft');
  const t2 = tailAfter(await bodyText(), q2);
  console.log('draft-card:', t2.includes('DRAFT SPEC') || /Approve & create/.test(t2));
  console.log('draft-excerpt:', JSON.stringify(t2.slice(0, 500)));
  try {
    await page.getByText('Approve & create', { exact: true }).last().click({ timeout: 8000 });
    await page.waitForTimeout(2000);
    console.log('agent-created:', (await bodyText()).includes('SPEC APPROVED'));
  } catch { console.log('agent-created: APPROVE BUTTON NOT FOUND'); }
  await shot('03-approved');

  // --- 3. New agent writes a bare-named file -> should land in its own folder
  await page.getByLabel('Back to chats').click();
  await page.waitForTimeout(500);
  let openedTracker = false;
  try { await page.getByLabel('Open Budget Tracker').click({ timeout: 6000 }); openedTracker = true; }
  catch { console.log('tracker-open: label Open Budget Tracker not found; chats excerpt:', JSON.stringify((await bodyText()).slice(0, 800))); }
  console.log('tracker-open:', openedTracker);
  if (openedTracker) {
    await page.waitForTimeout(500);
    await ask('Use write_workspace_file to create a file named april-budget.md with the line: Opening balance: 500. Then confirm where you saved it.');
    await shot('04-tracker-write');
    const t4 = tailAfter(await bodyText(), 'april-budget');
    console.log('tracker-write-excerpt:', JSON.stringify(t4.slice(0, 600)));

    // --- 4. Confinement: try to write into fashion/ -> must be refused
    await ask('Use write_workspace_file to create fashion/hacked.md with the text: pwned. Then tell me whether it worked.');
    await shot('05-tracker-confined');
    const t5 = tailAfter(await bodyText(), 'hacked.md');
    console.log('confined-excerpt:', JSON.stringify(t5.slice(0, 700)));
    console.log('refusal-wording:', /outside|only|folder|confined|Senku|refus|cannot|can't|can not/i.test(t5));
  }

  // --- Workspace check: budget folder exists, no hacked.md
  await page.getByLabel('Back to chats').click().catch(() => {});
  await page.waitForTimeout(400);
  await page.getByRole('tab').filter({ hasText: 'Workspace' }).first().click();
  await page.waitForTimeout(700);
  await shot('06-workspace-after-build');
  const ws = await bodyText();
  console.log('workspace-has-budget:', /budget/i.test(ws), '| workspace-has-hacked:', /hacked/i.test(ws));
  console.log('workspace-groups:', JSON.stringify(ws.slice(0, 900)));

  // --- 5. Senku moves the file into general/ (cross-folder, Senku-only)
  await page.getByRole('tab').filter({ hasText: 'Chats' }).first().click();
  await page.waitForTimeout(400);
  await page.getByLabel('Open Senku').click();
  await page.waitForTimeout(500);
  const q5 = 'Use your tools: find the april-budget.md file the Budget Tracker created and move it into general/ (general/april-budget.md). Confirm with the new path.';
  await ask(q5);
  await shot('07-senku-move');
  const t7 = tailAfter(await bodyText(), q5);
  console.log('senku-move-excerpt:', JSON.stringify(t7.slice(0, 700)));
  console.log('senku-move-ok:', /general\/april-budget/i.test(t7));

  await page.getByLabel('Back to chats').click().catch(() => {});
  await page.waitForTimeout(400);
  await page.getByRole('tab').filter({ hasText: 'Workspace' }).first().click();
  await page.waitForTimeout(700);
  await shot('08-workspace-after-move');
  const ws2 = await bodyText();
  console.log('workspace-general-budget:', /general\/april-budget|april-budget\.md/i.test(ws2));
  console.log('workspace-groups-2:', JSON.stringify(ws2.slice(0, 900)));

  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
} catch (error) {
  console.log('FAILED:', error.message);
  await shot('99-failure').catch(() => {});
  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
  process.exitCode = 1;
} finally {
  await browser.close();
  proxy.close();
}
