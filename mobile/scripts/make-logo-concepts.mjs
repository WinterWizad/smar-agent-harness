/**
 * Concept batch for the SMAR mark. Renders each SVG to PNG at 512 and 48 px
 * (headless Chromium) so the design can be inspected and iterated, not guessed.
 *
 * Run: node scripts/make-logo-concepts.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';
const WHITE = '#ffffff';

const concepts = [
  {
    id: 'S1-strap',
    name: 'Strap S',
    note: 'The S is a harness strap; the buckle sits at the crossing.',
    svg: `
      <path d="M 352 156 C 352 104 160 104 160 198 C 160 262 352 250 352 314 C 352 408 160 408 160 356"
        fill="none" stroke="${SLATE}" stroke-width="54" stroke-linecap="round"/>
      <rect x="300" y="230" width="88" height="88" rx="20" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S2-rails',
    name: 'Rails S',
    note: 'S built from three memory rails; the agent rides the top end.',
    svg: `
      <path d="M 340 140 H 200 Q 172 140 172 168 V 228 Q 172 256 200 256 H 312 Q 340 256 340 284 V 344 Q 340 372 312 372 H 172"
        fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="340" cy="140" r="46" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S3-solid',
    name: 'Solid S',
    note: 'Adobe-style block: solid field, S knocked out, node in the counter.',
    svg: `
      <rect x="96" y="96" width="320" height="320" rx="56" fill="${VERMILLION}"/>
      <path d="M 330 190 C 330 156 206 156 206 216 C 206 258 330 250 330 292 C 330 352 206 352 206 318"
        fill="none" stroke="${VELLUM}" stroke-width="40" stroke-linecap="round"/>
      <circle cx="268" cy="233" r="26" fill="${SLATE}"/>`,
  },
  {
    id: 'S4-ring',
    name: 'Harness ring',
    note: 'Belay ring with a gate; the node sits inside the harness.',
    svg: `
      <g fill="none" stroke="${SLATE}" stroke-width="58" stroke-linecap="round">
        <path d="M 356 128 H 236 Q 126 128 126 238 V 274 Q 126 384 236 384 H 356"/>
        <path d="M 356 384 Q 404 384 404 336 V 176 Q 404 128 356 128"/>
      </g>
      <circle cx="256" cy="256" r="58" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S5-knot',
    name: 'Strap knot',
    note: 'Two interlocked straps: agents coordinated into one harness.',
    svg: `
      <g fill="none" stroke-linecap="round">
        <rect x="120" y="200" width="230" height="112" rx="56" stroke="${SLATE}" stroke-width="52"/>
        <rect x="170" y="140" width="112" height="230" rx="56" stroke="${SLATE}" stroke-width="52"/>
      </g>
      <circle cx="256" cy="256" r="46" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S6-latch',
    name: 'Latch S',
    note: 'The kit latch, enlarged into the whole mark, with the node clipped in.',
    svg: `
      <path d="M 300 140 C 180 140 140 220 140 256 C 140 330 220 372 300 372 C 360 372 388 330 388 288"
        fill="none" stroke="${SLATE}" stroke-width="58" stroke-linecap="round"/>
      <path d="M 300 140 C 260 140 232 164 232 200"
        fill="none" stroke="${VERMILLION}" stroke-width="58" stroke-linecap="round"/>
      <circle cx="330" cy="288" r="52" fill="${VERMILLION}"/>`,
  },
];

const document = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const outDir = path.resolve(import.meta.dirname, '../../design/brand/concepts');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const concept of concepts) {
    const svg = document(concept.svg);
    fs.writeFileSync(path.join(outDir, `${concept.id}.svg`), svg);
    for (const size of [512, 48]) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<html><body style="margin:0;padding:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
      );
      await page.screenshot({ path: path.join(outDir, `${concept.id}-${size}.png`) });
    }
    console.log(`${concept.id}: ${concept.name} — ${concept.note}`);
  }
} finally {
  await browser.close();
}
console.log('out:', outDir);
