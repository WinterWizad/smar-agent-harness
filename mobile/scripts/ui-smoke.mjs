/**
 * Headless UI smoke test for the Expo web build.
 * Usage: node scripts/ui-smoke.mjs [baseUrl] [outDir]
 * Defaults to the Expo web dev server on :8081.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const baseUrl = process.argv[2] ?? 'http://localhost:8081';
const outDir = process.argv[3] ?? path.join(os.tmpdir(), 'smar-shots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});

const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot:', name);
};

const tab = (name) => page.getByRole('tab').filter({ hasText: name }).first();

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(900);
  await shot('01-chats');
  await page.screenshot({
    path: path.join(outDir, '01b-tabbar.png'),
    clip: { x: 0, y: 750, width: 390, height: 94 },
  });

  // ---- chat + demo reply
  await page.getByLabel('Open Fashion Helper').click();
  await page.waitForTimeout(600);
  await shot('02-chat');
  await page.getByLabel('Message', { exact: true }).fill('Would this olive overshirt work with my navy chinos?');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(4200);
  await shot('03-chat-reply');
  await page.getByLabel('Back to chats').click();
  await page.waitForTimeout(500);

  // ---- build
  await tab('Build').click();
  await page.waitForTimeout(600);
  await shot('04-build');

  // ---- workspace + file
  await tab('Workspace').click();
  await page.waitForTimeout(600);
  await shot('05-workspace');
  await page.getByLabel('Open fashion/style-profile.md').click();
  await page.waitForTimeout(600);
  await shot('06-file');
  await page.getByLabel('Back').click();
  await page.waitForTimeout(400);

  // ---- settings + keys sheet
  await tab('Settings').click();
  await page.waitForTimeout(600);
  await shot('07-settings');
  await page.getByText('API keys', { exact: true }).first().click();
  await page.waitForTimeout(500);
  await shot('08-api-keys');
  await page.getByLabel('Close sheet').click();
  await page.waitForTimeout(400);

  // ---- builder flow
  await tab('Chats').click();
  await page.waitForTimeout(400);
  await page.getByLabel('Open Senku').click();
  await page.waitForTimeout(500);
  await page.getByLabel('Message', { exact: true }).fill('Plan meals from my pantry and grocery budget');
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForTimeout(2200);
  await shot('09-builder-draft');
  await page.getByText('Approve & create', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  await shot('10-new-agent-chat');

  // ---- new session sheet
  await page.getByLabel('Agent menu').click();
  await page.waitForTimeout(500);
  await shot('11-agent-sheet');
  await page.getByText('New session', { exact: true }).first().click();
  await page.waitForTimeout(700);
  await shot('12-new-session');

  // ---- persistence after reload
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1000);
  await shot('13-after-reload');

  // ---- dark mode
  await tab('Settings').click();
  await page.waitForTimeout(500);
  await page.getByText('dark', { exact: true }).first().click();
  await page.waitForTimeout(700);
  await shot('14-settings-dark');
  await tab('Chats').click();
  await page.waitForTimeout(500);
  await shot('15-chats-dark');

  console.log('errors:', errors.length ? JSON.stringify(errors, null, 1) : 'none');
} catch (error) {
  console.log('FAILED:', error.message);
  await shot('99-failure');
  console.log('errors:', errors.length ? JSON.stringify(errors, null, 1) : 'none');
  process.exitCode = 1;
} finally {
  await browser.close();
}
