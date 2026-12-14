/**
 * SMAR mark concept round 2. Six genuinely different ideas rendered into one
 * contact sheet (single screenshot) at 256/48/24 px each.
 *
 * Run: node scripts/make-mark-contact-sheet.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const marks = [
  {
    id: 'K1',
    name: 'Socket',
    note: 'Square harness with one opening; the agent plugs it.',
    inner: `<path d="M 520 240 V 250 Q 520 180 450 180 H 250 Q 180 180 180 250 V 450 Q 180 520 250 520 H 450 Q 520 520 520 450 V 360"
        fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round"/>
      <circle cx="520" cy="300" r="56" fill="${VERMILLION}"/>`,
  },
  {
    id: 'K2',
    name: 'Carabiner',
    note: 'The harness part itself: oval frame, gate, node inside.',
    inner: `<path d="M 710 432 A 210 280 0 1 0 710 224"
        fill="none" stroke="${SLATE}" stroke-width="76" stroke-linecap="round"/>
      <path d="M 710 224 L 710 432" fill="none" stroke="${SLATE}" stroke-width="76" stroke-linecap="round"/>
      <circle cx="256" cy="328" r="84" fill="${VERMILLION}"/>`,
  },
  {
    id: 'K3',
    name: 'Ball terminal',
    note: 'Continuous S; the node is a ringed terminal, not a gap.',
    inner: `<path d="M 318 140 H 200 Q 172 140 172 168 V 228 Q 172 256 200 256 H 312 Q 340 256 340 284 V 344 Q 340 372 312 372 H 172"
        fill="none" stroke="${SLATE}" stroke-width="60" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="340" cy="140" r="66" fill="${VELLUM}"/>
      <circle cx="340" cy="140" r="40" fill="${VERMILLION}"/>`,
  },
  {
    id: 'K4',
    name: 'Tethered node',
    note: 'Agent outside the workspace frame, held by a short strap.',
    inner: `<rect x="150" y="150" width="290" height="290" rx="64" fill="none" stroke="${SLATE}" stroke-width="60"/>
      <path d="M 440 330 L 500 330" stroke="${SLATE}" stroke-width="52" stroke-linecap="round"/>
      <circle cx="500" cy="330" r="58" fill="${VERMILLION}"/>`,
  },
  {
    id: 'K5',
    name: 'Buckle',
    note: 'Belt buckle: frame, prong bar, agent as the pin.',
    inner: `<rect x="120" y="196" width="360" height="200" rx="70" fill="none" stroke="${SLATE}" stroke-width="60"/>
      <path d="M 300 196 V 396" stroke="${SLATE}" stroke-width="52"/>
      <circle cx="300" cy="296" r="52" fill="${VERMILLION}"/>`,
  },
  {
    id: 'K6',
    name: 'Weave',
    note: 'Two straps crossing over/under: coordination, one node.',
    inner: `<g fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round">
        <path d="M 140 240 H 232"/>
        <path d="M 280 240 H 372"/>
        <path d="M 140 272 H 232"/>
        <path d="M 280 272 H 372"/>
        <path d="M 256 110 V 402"/>
      </g>
      <circle cx="256" cy="256" r="58" fill="${VERMILLION}"/>`,
  },
];

const card = (mark) => `
  <article>
    <h3>${mark.id} · ${mark.name}</h3>
    <div class="row">
      <div class="icon" style="width:256px;height:256px">${svg(mark.inner, 256)}</div>
      <div class="icon" style="width:48px;height:48px">${svg(mark.inner, 48)}</div>
      <div class="icon" style="width:24px;height:24px">${svg(mark.inner, 24)}</div>
    </div>
    <p>${mark.note}</p>
  </article>`;

function svg(inner, size) {
  return `<svg viewBox="0 0 512 512" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;
}

const html = `<!doctype html><html><head><meta charset="utf-8"/><style>
  body { margin:0; background:${VELLUM}; font-family: ui-sans-serif, system-ui, "Segoe UI", sans-serif; color:${SLATE}; }
  main { display:grid; grid-template-columns: repeat(3, 1fr); gap:18px; padding:24px; }
  article { background:#fff; border:1px solid #e5e7eb; border-radius:16px; padding:16px 18px; }
  h3 { margin:0 0 10px; font-size:15px; }
  .row { display:flex; align-items:flex-end; gap:12px; }
  .icon { border-radius:20%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:${VELLUM}; }
  p { margin:10px 0 0; font-size:12px; color:#676767; line-height:1.45; }
</style></head><body><main>${marks.map(card).join('')}</main></body></html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/contact-sheet.html');
fs.writeFileSync(out, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 720 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + out.replace(/\\/g, '/'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.resolve(import.meta.dirname, '../../design/brand/contact-sheet.png'), fullPage: true });
  console.log('wrote', out);
  console.log('sheet: design/brand/contact-sheet.png');
} finally {
  await browser.close();
}
