/**
 * Final refinement round for the SMAR monogram: where the agent node lives
 * inside the S. Renders 512 + 24 px PNGs for inspection.
 *
 * Run: node scripts/make-s2-final-round.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const variants = [
  {
    id: 'F1',
    name: 'Node in the counter',
    svg: `<path d="M 340 140 H 200 Q 172 140 172 168 V 228 Q 172 256 200 256 H 312 Q 340 256 340 284 V 344 Q 340 372 312 372 H 172"
        fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="250" cy="198" r="38" fill="${VERMILLION}"/>`,
  },
  {
    id: 'F2',
    name: 'Node threaded through the rail',
    svg: `<path d="M 318 140 H 200 Q 172 140 172 168 V 228 Q 172 256 200 256 H 312 Q 340 256 340 284 V 344 Q 340 372 312 372 H 172"
        fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="330" cy="140" r="46" fill="${VERMILLION}"/>`,
  },
  {
    id: 'F3',
    name: 'Node as the hinge',
    svg: `<path d="M 340 140 H 200 Q 172 140 172 168 V 220 Q 172 248 200 248 H 238"
        fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M 172 372 H 312 Q 340 372 340 344 V 292 Q 340 264 312 264 H 274"
        fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="256" cy="256" r="46" fill="${VERMILLION}"/>`,
  },
];

const document = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const outDir = path.resolve(import.meta.dirname, '../../design/brand/concepts');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const variant of variants) {
    const svg = document(variant.svg);
    fs.writeFileSync(path.join(outDir, `${variant.id}.svg`), svg);
    for (const size of [512, 24]) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<html><body style="margin:0;padding:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
      );
      await page.screenshot({ path: path.join(outDir, `${variant.id}-${size}.png`) });
    }
    console.log(`${variant.id}: ${variant.name}`);
  }
} finally {
  await browser.close();
}
