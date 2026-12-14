/**
 * Geometry reference for the clasp: two symmetric jaws hugging the node.
 * Rendered to design/brand/gen/clasp-reference.png and fed to the image model
 * as a structural reference (not as the final artwork).
 * Run: node scripts/make-clasp-reference.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const CX = 256;
const CY = 256;
const BALL_R = 92;
const GAP = 20;
const STROKE = 44;
const ARC_R = BALL_R + GAP + STROKE / 2;

const pt = (deg, r = ARC_R) => [
  CX + r * Math.cos((deg * Math.PI) / 180),
  CY - r * Math.sin((deg * Math.PI) / 180),
];

function jaw(fromDeg, toDeg, tangLen) {
  const [x1, y1] = pt(fromDeg);
  const [x2, y2] = pt(toDeg);
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  // Arc drawn clockwise on screen when going from the upper point to the lower.
  const sweep = fromDeg > toDeg ? 1 : 0;
  const [tx1, ty1] = pt(fromDeg, ARC_R + tangLen);
  const [tx2, ty2] = pt(toDeg, ARC_R + tangLen);
  return `
    <path d="M ${tx1} ${ty1} L ${x1} ${y1} A ${ARC_R} ${ARC_R} 0 ${large} ${sweep} ${x2} ${y2} L ${tx2} ${ty2}"
      fill="none" stroke="${SLATE}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// Left jaw spans the left side, right jaw the right side; openings top and bottom.
const left = jaw(125, 235, 34);
const right = jaw(305, 415, 34);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${VELLUM}"/>
  ${left}
  ${right}
  <circle cx="${CX}" cy="${CY}" r="${BALL_R}" fill="${VERMILLION}"/>
</svg>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/gen/clasp-reference.png');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({ path: out });
  console.log(`reference: ${out}`);
} finally {
  await browser.close();
}
