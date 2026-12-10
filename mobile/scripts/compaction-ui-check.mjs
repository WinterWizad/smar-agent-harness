/**
 * Runtime drill for compaction + sessions in the web build.
 * Usage: node scripts/compaction-ui-check.mjs [baseUrl] [outDir]
 * Demo mode is fine here: localSummary does not need a model.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const baseUrl = process.argv[2] ?? 'http://localhost:8081';
const outDir = process.argv[3] ?? path.join(os.tmpdir(), 'smar-compaction');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
});

const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot:', name);
};
const body = () => page.evaluate(() => document.body.innerText);
const send = async (text) => {
  await page.getByLabel('Message', { exact: true }).fill(text);
  await page.getByLabel('Send message', { exact: true }).click();
  await page.waitForFunction(
    () =>
      !document.body.innerText.includes('Thinking') &&
      !document.body.innerText.includes('Replying…') &&
      !document.body.innerText.includes('\nStop\n'),
    undefined,
    { timeout: 60000 },
  );
  await page.waitForTimeout(400);
};

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(900);

  await page.getByLabel('Open Fashion Helper').click();
  await page.waitForTimeout(600);

  // Seed 3 exchanges so manual compaction has turns to archive (>4 messages).
  await send('My jacket size is M. Remember that for outfits.');
  await send('What palette do you have saved for me?');
  await send('Suggest one outfit for Friday using that palette.');
  await shot('01-seeded');

  // Manual compaction from the agent sheet.
  await page.getByLabel('Agent menu').click();
  await page.waitForTimeout(500);
  await page.getByText('Compact context', { exact: true }).click();
  await page.waitForTimeout(2500);
  await shot('02-compacted');
  let text = await body();
  console.log('summary-card:', text.includes('EARLIER CONVERSATION'));
  console.log('toast:', text.includes('Earlier turns summarised') || text.includes('summarised'));

  // New session: empty thread, memory carries over. Close the still-open
  // agent sheet first (compactNow does not close it).
  await page.getByLabel('Close sheet').click();
  await page.waitForTimeout(500);
  await page.getByLabel('Agent menu').click();
  await page.waitForTimeout(500);
  await page.getByText('New session', { exact: true }).first().click();
  await page.waitForTimeout(700);
  await shot('03-new-session');
  text = await body();
  console.log('fresh-thread:', !text.includes('EARLIER CONVERSATION') && text.includes('New session'));

  // Switch back to the first session: the compacted thread must be there.
  await page.getByLabel('Agent menu').click();
  await page.waitForTimeout(500);
  await page.getByText(/Sessions \(\d+\)/).click();
  await page.waitForTimeout(500);
  await shot('04-sessions-list');
  const rows = page.getByText(/messages · updated/);
  console.log('session-rows:', await rows.count());
  // First session in the list is the newest; click the row that mentions messages.
  await rows.last().click();
  await page.waitForTimeout(700);
  await shot('05-switched-back');
  text = await body();
  console.log('compacted-thread-back:', text.includes('EARLIER CONVERSATION'));

  // Persistence: reload keeps the summary card.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1000);
  await page.getByLabel('Open Fashion Helper').click();
  await page.waitForTimeout(700);
  await shot('06-after-reload');
  text = await body();
  console.log('persisted-after-reload:', text.includes('EARLIER CONVERSATION'));

  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
} catch (error) {
  console.log('FAILED:', error.message);
  await shot('99-failure');
  console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 4), null, 1) : 'none');
  process.exitCode = 1;
} finally {
  await browser.close();
}
