/**
 * Five logo directions for SMAR, as one contact sheet.
 * Run: node scripts/make-five-directions.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const directions = [
  {
    id: 'D1',
    name: 'Harness Ring',
    mechanism: 'Containment + closure',
    inner: `<circle cx="256" cy="256" r="150" fill="none" stroke="${SLATE}" stroke-width="60"
        stroke-linecap="round" stroke-dasharray="800 142" transform="rotate(-60 256 256)"/>
      <circle cx="256" cy="256" r="62" fill="${VERMILLION}"/>`,
  },
  {
    id: 'D2',
    name: 'S-Strap',
    mechanism: 'Lettermark + buckle',
    inner: `<path d="M 352 156 C 352 104 160 104 160 198 C 160 262 352 250 352 314 C 352 408 160 408 160 356"
        fill="none" stroke="${SLATE}" stroke-width="54" stroke-linecap="round"/>
      <rect x="300" y="230" width="88" height="88" rx="20" fill="${VERMILLION}"/>`,
  },
  {
    id: 'D3',
    name: 'Knot',
    mechanism: 'Structure + coordination',
    inner: `<g fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round">
        <path d="M 96 256 H 200"/><path d="M 312 256 H 416"/>
        <path d="M 256 96 V 416"/>
      </g>
      <circle cx="256" cy="256" r="52" fill="${VERMILLION}"/>`,
  },
  {
    id: 'D4',
    name: 'Gauge',
    mechanism: 'Precision + control',
    inner: `<g fill="none" stroke="${SLATE}" stroke-width="34" stroke-linecap="round">
        <path d="M 116 330 A 180 180 0 1 1 396 330"/>
        <path d="M 166 306 A 120 120 0 1 1 346 306"/>
      </g>
      <path d="M 256 256 L 330 190" stroke="${VERMILLION}" stroke-width="34" stroke-linecap="round"/>
      <circle cx="256" cy="256" r="32" fill="${VERMILLION}"/>`,
  },
  {
    id: 'D5',
    name: 'Stamp',
    mechanism: 'Solid field + knockout',
    inner: `<rect x="96" y="96" width="320" height="320" rx="56" fill="${VERMILLION}"/>
      <path d="M 330 190 C 330 156 206 156 206 216 C 206 258 330 250 330 292 C 330 352 206 352 206 318"
        fill="none" stroke="${VELLUM}" stroke-width="40" stroke-linecap="round"/>
      <circle cx="268" cy="233" r="26" fill="${SLATE}"/>`,
  },
];

const svg = (inner) =>
  `<svg viewBox="0 0 512 512" width="256" height="256" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const html = `<!doctype html><html><head><meta charset="utf-8"/><style>
  body { margin:0; background:${VELLUM}; font-family: ui-sans-serif, system-ui, "Segoe UI", sans-serif; color:${SLATE}; }
  main { display:flex; gap:16px; padding:24px; }
  article { background:#fff; border:1px solid #e5e7eb; border-radius:16px; padding:14px; width:284px; }
  .icon { border-radius:20%; overflow:hidden; width:256px; height:256px; }
  h3 { margin:10px 0 2px; font-size:16px; }
  .m { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:${VERMILLION}; font-weight:600; }
</style></head><body><main>${directions
  .map(
    (d) => `<article><div class="icon">${svg(d.inner)}</div><h3>${d.id} · ${d.name}</h3><div class="m">${d.mechanism}</div></article>`,
  )
  .join('')}</main></body></html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/five-directions.html');
fs.writeFileSync(out, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1560, height: 380 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + out.replace(/\\/g, '/'));
  await page.waitForTimeout(250);
  const png = path.resolve(import.meta.dirname, '../../design/brand/five-directions.png');
  await page.screenshot({ path: png, fullPage: true });
  console.log('wrote', out);
  console.log('sheet:', png);
} finally {
  await browser.close();
}
