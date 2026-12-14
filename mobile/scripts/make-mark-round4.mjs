/**
 * Mark exploration round 4, designed to be SEEN: six structurally different
 * constructions rendered into one contact sheet at 260 px, plus 48/24 px.
 * Run: node scripts/make-mark-round4.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

const marks = [
  {
    id: 'M1',
    name: 'Ribbon S',
    note: 'S as one ribbon; the node fills the fold where the ribbon crosses under.',
    inner: `<path d="M 340 170 C 340 104 172 104 172 204 C 172 252 214 268 252 272"
        fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round"/>
      <path d="M 260 240 C 298 244 340 260 340 308 C 340 408 172 408 172 342"
        fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round"/>
      <circle cx="256" cy="256" r="40" fill="${VERMILLION}"/>`,
  },
  {
    id: 'M2',
    name: 'Arc S',
    note: 'S built from two true arcs, the classic construction.',
    inner: `<path d="M 256 96 A 104 104 0 1 0 256 304" fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round"/>
      <path d="M 256 208 A 104 104 0 1 1 256 416" fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round"/>
      <circle cx="256" cy="256" r="38" fill="${VERMILLION}"/>`,
  },
  {
    id: 'M3',
    name: 'Diamond grip',
    note: 'The grip rotated 45°: a clamp, not a phone.',
    inner: `<g transform="rotate(45 256 256)" fill="none" stroke="${SLATE}" stroke-width="64" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 352 200 H 300 Q 270 200 270 230 V 282 M 270 230 Q 270 200 240 200 H 160"/>
        <path d="M 160 312 H 212 Q 242 312 242 282 V 230 M 242 282 Q 242 312 272 312 H 352"/>
      </g>
      <circle cx="256" cy="256" r="72" fill="${VERMILLION}"/>`,
  },
  {
    id: 'M4',
    name: 'Hook',
    note: 'An open hook holding the node: the harness as a clasp.',
    inner: `<path d="M 330 150 A 180 180 0 1 0 330 362" fill="none" stroke="${SLATE}" stroke-width="68" stroke-linecap="round"/>
      <circle cx="382" cy="256" r="58" fill="${VERMILLION}"/>`,
  },
  {
    id: 'M5',
    name: 'Cradle',
    note: 'One open socket under the node; calm and symmetric.',
    inner: `<path d="M 330 190 A 210 210 0 1 0 330 322" fill="none" stroke="${SLATE}" stroke-width="68" stroke-linecap="round"/>
      <circle cx="256" cy="256" r="64" fill="${VERMILLION}"/>`,
  },
  {
    id: 'M6',
    name: 'Stamp S',
    note: 'Solid field, S knocked out, node in the counter (Adobe mechanism).',
    inner: `<rect x="96" y="96" width="320" height="320" rx="60" fill="${VERMILLION}"/>
      <path d="M 268 168 A 62 62 0 1 0 268 292" fill="none" stroke="${VELLUM}" stroke-width="40" stroke-linecap="round"/>
      <path d="M 268 230 A 62 62 0 1 1 268 354" fill="none" stroke="${VELLUM}" stroke-width="40" stroke-linecap="round"/>
      <circle cx="268" cy="230" r="24" fill="${SLATE}"/>`,
  },
];

const svg = (inner, size) =>
  `<svg viewBox="0 0 512 512" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="${VELLUM}"/>${inner}</svg>`;

const card = (m) => `
  <article>
    <h3>${m.id} · ${m.name}</h3>
    <div class="row">
      <div class="icon" style="width:260px;height:260px">${svg(m.inner, 260)}</div>
      <div class="col">
        <div class="icon" style="width:48px;height:48px">${svg(m.inner, 48)}</div>
        <div class="icon" style="width:24px;height:24px">${svg(m.inner, 24)}</div>
      </div>
    </div>
    <p>${m.note}</p>
  </article>`;

const html = `<!doctype html><html><head><meta charset="utf-8"/><style>
  body { margin:0; background:${VELLUM}; font-family: ui-sans-serif, system-ui, "Segoe UI", sans-serif; color:${SLATE}; }
  main { display:grid; grid-template-columns: repeat(3, 1fr); gap:16px; padding:20px; }
  article { background:#fff; border:1px solid #e5e7eb; border-radius:16px; padding:14px 16px; }
  h3 { margin:0 0 10px; font-size:15px; }
  .row { display:flex; align-items:flex-end; gap:14px; }
  .col { display:flex; flex-direction:column; gap:10px; }
  .icon { border-radius:20%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:${VELLUM}; }
  p { margin:10px 0 0; font-size:12px; color:#676767; line-height:1.45; }
</style></head><body><main>${marks.map(card).join('')}</main></body></html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/mark-round4.html');
fs.writeFileSync(out, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + out.replace(/\\/g, '/'));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.resolve(import.meta.dirname, '../../design/brand/mark-round4.png'), fullPage: true });
  console.log('sheet: design/brand/mark-round4.png');
} finally {
  await browser.close();
}
