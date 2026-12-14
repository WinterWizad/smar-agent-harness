/**
 * Two candidate marks, drawn: S-strap with a threaded buckle, and a carabiner.
 * One contact sheet for comparison.
 * Run: node scripts/make-mark-round3.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const S = 'M 340 150 C 340 98 172 98 172 190 C 172 262 340 250 340 322 C 340 404 172 404 172 362';

const strap = `
  <g transform="rotate(-24 256 256)">
    <path d="${S}" fill="none" stroke="${SLATE}" stroke-width="58" stroke-linecap="round"/>
    <rect x="136" y="186" width="240" height="140" rx="30" fill="${VELLUM}"/>
    <rect x="136" y="186" width="240" height="140" rx="30" fill="none" stroke="${SLATE}" stroke-width="26"/>
    <path d="M 256 192 V 320" stroke="${SLATE}" stroke-width="24"/>
    <path d="M 256 192 V 320" stroke="${VERMILLION}" stroke-width="10" stroke-dasharray="0" stroke-linecap="round" opacity="0"/>
    <circle cx="256" cy="256" r="20" fill="${VERMILLION}"/>
  </g>`;

const carabiner = `
  <g transform="rotate(-18 256 256)">
    <path d="M 322 132 C 322 96 292 78 256 78 C 160 78 96 170 96 280 C 96 372 150 434 226 434"
      fill="none" stroke="${SLATE}" stroke-width="76" stroke-linecap="round"/>
    <path d="M 226 434 C 274 434 306 410 322 372 L 336 160"
      fill="none" stroke="${SLATE}" stroke-width="52" stroke-linecap="round"/>
    <path d="M 336 160 C 340 132 330 112 310 118"
      fill="none" stroke="${SLATE}" stroke-width="52" stroke-linecap="round"/>
    <circle cx="196" cy="330" r="52" fill="${VERMILLION}"/>
  </g>`;

const marks = [
  { id: 'R1', name: 'S-strap, threaded buckle', inner: strap },
  { id: 'R2', name: 'Carabiner', inner: carabiner },
];

const svg = (inner, size) =>
  `<svg viewBox="0 0 512 512" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const card = (mark) => `
  <article>
    <h3>${mark.id} · ${mark.name}</h3>
    <div class="row">
      <div class="icon" style="width:256px;height:256px">${svg(mark.inner, 256)}</div>
      <div class="icon" style="width:48px;height:48px">${svg(mark.inner, 48)}</div>
    </div>
  </article>`;

const html = `<!doctype html><html><head><meta charset="utf-8"/><style>
  body { margin:0; background:${VELLUM}; font-family: ui-sans-serif, system-ui, "Segoe UI", sans-serif; color:${SLATE}; }
  main { display:flex; gap:18px; padding:24px; }
  article { background:#fff; border:1px solid #e5e7eb; border-radius:16px; padding:16px; }
  h3 { margin:0 0 12px; font-size:15px; }
  .row { display:flex; align-items:flex-end; gap:14px; }
  .icon { border-radius:20%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:${VELLUM}; }
</style></head><body><main>${marks.map(card).join('')}</main></body></html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/mark-round3.html');
fs.writeFileSync(out, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 380 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + out.replace(/\\/g, '/'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.resolve(import.meta.dirname, '../../design/brand/mark-round3.png'), fullPage: true });
  console.log('sheet: design/brand/mark-round3.png');
} finally {
  await browser.close();
}
