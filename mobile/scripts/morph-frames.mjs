/**
 * Records the watch → dial morph frame-by-frame on the Expo web build.
 * Usage: node morph-frames.mjs [baseUrl] [outDir]
 */
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { chromium } from 'playwright';

const baseUrl = process.argv[2] ?? 'http://localhost:8081';
const outDir = process.argv[3] ?? path.join(os.tmpdir(), 'smar-morph');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const tab = (name) => page.getByRole('tab').filter({ hasText: name }).first();

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByText('SMAR', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(900);

  await tab('Settings').click();
  await page.waitForTimeout(500);
  await page.getByLabel('Device mode').click();
  await page.waitForTimeout(600);
  await tab('Chats').click();
  await page.waitForTimeout(900);
  await shot('m0-face');

  await page.getByLabel('Choose an agent').click();
  await page.waitForTimeout(60);
  await shot('m1');
  await page.waitForTimeout(90);
  await shot('m2');
  await page.waitForTimeout(90);
  await shot('m3');
  await page.waitForTimeout(90);
  await shot('m4');
  await page.waitForTimeout(400);
  await shot('m5-open');

  await page.getByLabel('Close agent dial').last().click();
  await page.waitForTimeout(80);
  await shot('m6');
  await page.waitForTimeout(120);
  await shot('m7');
  await page.waitForTimeout(500);
  await shot('m8-face');

  console.log('errors:', errors.length ? errors.slice(0, 5) : 'none');
} catch (error) {
  console.log('FAILED:', error.message);
  await shot('m-failure');
  console.log('errors:', errors.slice(0, 5));
  process.exitCode = 1;
} finally {
  await browser.close();
}
