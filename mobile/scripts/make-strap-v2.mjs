/**
 * Strap-through-buckle iteration: the strap must visibly thread OVER the
 * buckle's center bar and UNDER its frame, or the buckle looks pasted on.
 * Run: node scripts/make-strap-v2.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const S = 'M 340 150 C 340 98 172 98 172 190 C 172 262 340 250 340 322 C 340 404 172 404 172 362';

// Same spine, clipped to the buckle zone so it can be redrawn in front.
const S_FRONT = 'M 214 236 C 260 232 316 244 344 274';

const mark = `
  <g transform="rotate(-24 256 256)">
    <path d="${S}" fill="none" stroke="${SLATE}" stroke-width="58" stroke-linecap="round"/>
    <rect x="146" y="196" width="220" height="120" rx="24" fill="${VELLUM}"/>
    <rect x="146" y="196" width="220" height="120" rx="24" fill="none" stroke="${VERMILLION}" stroke-width="22"/>
    <path d="M 256 200 V 312" stroke="${SLATE}" stroke-width="26"/>
    <path d="${S_FRONT}" fill="none" stroke="${SLATE}" stroke-width="58" stroke-linecap="round"/>
    <path d="M 256 200 V 312" stroke="${VERMILLION}" stroke-width="10" stroke-linecap="round"/>
  </g>`;

const document = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const outDir = path.resolve(import.meta.dirname, '../../design/brand/concepts');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const svg = document(mark);
  fs.writeFileSync(path.join(outDir, 'strap-v2.svg'), svg);
  for (const size of [512, 64]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;padding:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
    );
    await page.screenshot({ path: path.join(outDir, `strap-v2-${size}.png`) });
  }
  console.log('rendered strap-v2');
} finally {
  await browser.close();
}
