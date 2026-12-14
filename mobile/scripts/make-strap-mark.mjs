/**
 * One mark, developed properly: the S as a strap, held by a buckle.
 * Renders 512 + 64 px for inspection.
 * Run: node scripts/make-strap-mark.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

// S spine: a drawn letter, not a rail diagram.
const S = 'M 340 150 C 340 98 172 98 172 190 C 172 262 340 250 340 322 C 340 404 172 404 172 362';

// Buckle sits on the S waist, aligned with the diagonal.
const mark = `
  <g transform="rotate(-24 256 256)">
    <path d="${S}" fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round"/>
    <rect x="166" y="198" width="180" height="116" rx="26" fill="${VELLUM}"/>
    <rect x="166" y="198" width="180" height="116" rx="26" fill="none" stroke="${VERMILLION}" stroke-width="22"/>
    <path d="M 256 204 V 232" stroke="${VERMILLION}" stroke-width="20" stroke-linecap="round"/>
    <circle cx="256" cy="252" r="16" fill="${VERMILLION}"/>
  </g>`;

const document = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const outDir = path.resolve(import.meta.dirname, '../../design/brand/concepts');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const svg = document(mark);
  fs.writeFileSync(path.join(outDir, 'strap-mark.svg'), svg);
  for (const size of [512, 64]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;padding:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
    );
    await page.screenshot({ path: path.join(outDir, `strap-mark-${size}.png`) });
  }
  console.log('rendered strap-mark at 512 and 64');
} finally {
  await browser.close();
}
