/**
 * End-to-end test against the real NVIDIA NIM API, driven through the app UI.
 * Browsers block NVIDIA CORS from localhost, so this script runs a tiny
 * OPTIONS/forwarding proxy and points the app's endpoint at it. The API key is
 * typed into Settings exactly as a user would; it is never logged.
 *
 * Usage: node scripts/live-test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const envFile = path.join(root, '.env.testing');
// CI provides the key through the environment (a repo secret); locally it is
// read from the git-ignored .env.testing file. It is never logged.
const fileKey = fs.existsSync(envFile)
  ? fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .find((line) => line.startsWith('NVIDIA_API_KEY='))
      ?.slice('NVIDIA_API_KEY='.length)
      .trim()
  : undefined;
const key = process.env.NVIDIA_API_KEY?.trim() || fileKey;
if (!key) {
  console.error('No NVIDIA_API_KEY (set the env var or put it in .env.testing)');
  process.exit(2);
}

const outDir = process.env.SMAR_LIVE_OUT ?? path.join(os.tmpdir(), 'smar-live');
fs.mkdirSync(outDir, { recursive: true });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, accept',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '600',
};

const proxy = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS).end();
    return;
  }
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
    res.writeHead(404, CORS).end('not found');
    return;
  }
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    try {
      const upstream = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: req.headers.authorization ?? `Bearer ${key}`,
          Accept: req.headers.accept ?? 'application/json',
        },
        body: Buffer.concat(chunks),
      });
      res.writeHead(upstream.status, {
        ...CORS,
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-cache',
      });
      if (!upstream.body) {
        res.end(await upstream.text());
        return;
      }
      const reader = upstream.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      res.end();
    } catch (error) {
      res.writeHead(502, CORS).end(JSON.stringify({ error: { message: error.message } }));
    }
  });
});
await new Promise((resolve) => proxy.listen(4174, resolve));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
    errors.push(`console: ${message.text()}`);
  }
});

const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const waitIdle = async () => {
  await page.waitForFunction(
    () =>
      !document.body.innerText.includes('Thinking') &&
      !document.body.innerText.includes('Replying…') &&
      !document.body.innerText.includes('\\nStop\\n'),
    undefined,
    { timeout: 180000 },
  );
};

try {
  await page.goto('http://localhost:8081', { waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);

  // --- configure provider through the UI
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
  await page.waitForTimeout(300);

  await page.getByText('Endpoint', { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByPlaceholder('https://integrate.api.nvidia.com/v1').fill('http://localhost:4174/v1');
  await page.getByText('Save endpoint', { exact: true }).click();
  await page.waitForTimeout(500);

  // --- pick the model under test (override with LIVE_MODEL, e.g. minimaxai/minimax-m3.1-flash;
  // MiniMax on NIM repeatedly exceeded 120s to first token from CI runners, so it is not the default)
  const liveModel = process.env.LIVE_MODEL?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  await page.getByText('Model', { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByText('Add a custom model id', { exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByPlaceholder('e.g. nvidia/new-model-id').fill(liveModel);
  await page.getByText('Use model', { exact: true }).click();
  await page.waitForTimeout(600);

  const settingsText = await page.evaluate(() => document.body.innerText);
  console.log('model-selected:', settingsText.includes(liveModel));
  await shot('01-settings-configured');

  // --- real chat reply
  await page.getByRole('tab').filter({ hasText: 'Chats' }).first().click();
  await page.waitForTimeout(500);
  await page.getByLabel('Open Fashion Helper').click();
  await page.waitForTimeout(500);
  await page
    .getByLabel('Message', { exact: true })
    .fill('In two short sentences: does an olive overshirt work with navy chinos, and why?');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await shot('02-live-chat');
  const chatText = await page.evaluate(() => document.body.innerText);
  console.log('demo-banner:', chatText.includes('Demo mode'));
  const reply = chatText.split('Fashion Helper').pop()?.slice(0, 500) ?? '';
  console.log('reply-excerpt:', JSON.stringify(reply.slice(0, 320)));

  // --- builder with the real model
  await page.getByLabel('Back to chats').click();
  await page.waitForTimeout(400);
  await page.getByLabel('Open Senku').click();
  await page.waitForTimeout(500);
  await page
    .getByLabel('Message', { exact: true })
    .fill('An agent that tracks my reading list and summarizes articles I send');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await shot('03-live-builder-draft');
  const draftText = await page.evaluate(() => document.body.innerText);
  console.log('draft-card:', draftText.includes('DRAFT SPEC'));
  console.log('senku-named:', draftText.includes('Senku'));

  // --- tool call: workspace tools (network-free, works under browser CORS)
  await page.getByLabel('Back to chats').click();
  await page.waitForTimeout(400);
  await page.getByLabel('Open Fashion Helper').click();
  await page.waitForTimeout(400);
  await page
    .getByLabel('Message', { exact: true })
    .fill('Use your workspace tools: list the files you can read, then read fashion/style-profile.md and tell me my palette in one short line.');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await shot('04-live-tool');
  const toolText = await page.evaluate(() => document.body.innerText);
  console.log('tool-activity:', toolText.includes('TOOL ACTIVITY'));
  console.log('palette-answered:', /muted|olive|oat|slate/i.test(toolText.split('Use your workspace tools').pop() ?? ''));
  console.log('tool-excerpt:', JSON.stringify(toolText.slice(-800)));

  // --- real network tool (api.github.com allows browser CORS)
  await page
    .getByLabel('Message', { exact: true })
    .fill('Use fetch_url on https://jsonplaceholder.typicode.com/todos/1 and tell me the todo title.');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await shot('05-live-fetch');
  const fetchText = await page.evaluate(() => document.body.innerText);
  console.log('fetch-tool:', fetchText.includes('Fetched jsonplaceholder.typicode.com'));
  console.log('fetch-excerpt:', JSON.stringify(fetchText.slice(-600)));

  // --- approve the model-generated draft
  await page.getByLabel('Back to chats').click();
  await page.waitForTimeout(400);
  await page.getByLabel('Open Senku').click();
  await page.waitForTimeout(600);
  await page.getByText('Approve & create', { exact: true }).last().click();
  await page.waitForTimeout(1800);
  await shot('06-live-approved');
  const approvedText = await page.evaluate(() => document.body.innerText);
  console.log('agent-created:', approvedText.includes('SPEC APPROVED'));

  // --- memory extraction on the new agent
  await page
    .getByLabel('Message', { exact: true })
    .fill('Remember: I prefer short articles and sci-fi recommendations for my reading list.');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(1500);
  await waitIdle();
  await shot('07-live-memory');
  const memoryText = await page.evaluate(() => document.body.innerText);
  // The save can land as the automatic memory card or through the agent's own
  // write tools, so check the part after the prompt for either outcome.
  const memoryTail = memoryText.split('Remember:').pop() ?? '';
  console.log('memory-saved:', /saved to|updated .*reading-list|reading-list\.md/i.test(memoryTail));
  console.log('memory-excerpt:', JSON.stringify(memoryText.slice(-600)));

  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
} catch (error) {
  console.log('FAILED:', error.message);
  await shot('99-live-failure');
  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
  process.exitCode = 1;
} finally {
  await browser.close();
  proxy.close();
}
