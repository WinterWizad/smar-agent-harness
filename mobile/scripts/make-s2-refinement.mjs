/**
 * S2 "Rails S" refinement round. Four optical variants rendered to PNG so the
 * design can be inspected at real sizes, then measured at 24/16 px.
 *
 * Run: node scripts/make-s2-refinement.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

// The S is one continuous rail: top bar (right to left), left bend, middle bar
// (left to right), right bend, bottom bar (right to left).
const sPath = ({ r = 28, stroke = 56, top = 140, mid = 256, bottom = 372, left = 172, right = 340 }) =>
  `M ${right} ${top} H ${left + r} Q ${left} ${top} ${left} ${top + r} V ${mid - r} Q ${left} ${mid} ${left + r} ${mid} H ${right - r} Q ${right} ${mid} ${right} ${mid + r} V ${bottom - r} Q ${right} ${bottom} ${right - r} ${bottom} H ${left}`;

const variants = [
  {
    id: 'S2a',
    name: 'Rails S (baseline)',
    note: 'What you saw in the batch.',
    svg: `<path d="${sPath({})}" fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="340" cy="140" r="46" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S2b',
    name: 'Rounder, lighter',
    note: 'Larger bends, 48 stroke: friendlier, less boxy.',
    svg: `<path d="${sPath({ r: 34, stroke: 48, left: 180, right: 332 })}" fill="none" stroke="${SLATE}" stroke-width="48" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="332" cy="140" r="48" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S2c',
    name: 'Node in the counter',
    note: 'The agent sits inside the S, not on its end.',
    svg: `<path d="${sPath({})}" fill="none" stroke="${SLATE}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="256" cy="198" r="44" fill="${VERMILLION}"/>`,
  },
  {
    id: 'S2d',
    name: 'Heavier, tighter',
    note: '64 stroke, small bends: more stamp, stronger at 16 px.',
    svg: `<path d="${sPath({ r: 18, stroke: 64, left: 168, right: 344 })}" fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="344" cy="140" r="54" fill="${VERMILLION}"/>`,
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
  for (const variant of variants) {
    const svg = document(variant.svg);
    fs.writeFileSync(path.join(outDir, `${variant.id}.svg`), svg);
    for (const size of [512, 48, 24, 16]) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<html><body style="margin:0;padding:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
      );
      await page.screenshot({ path: path.join(outDir, `${variant.id}-${size}.png`) });
    }
    console.log(`${variant.id} ${variant.name}: ${variant.note}`);
  }
} finally {
  await browser.close();
}
