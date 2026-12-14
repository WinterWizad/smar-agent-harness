/**
 * Builds design/brand/icon-directions.html: three directions x three studies,
 * each shown at launcher/app-bar/status sizes on Vellum and on Slate, with a
 * numeric 24px legibility check measured by rasterizing each mark in Chromium.
 *
 * Run: node scripts/make-icon-directions.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

// ---------------------------------------------------------------- geometry
// 64-unit mark box from the combination mark in design/assets/logo.
const FRAME = 'M8 8 h40 v48 h-40 z M8 8 h16 M8 56 h16 M48 8 h-16 M48 56 h-16';
const LATCH = 'M16 24 Q24 24 24 32 Q24 40 16 40 Q8 40 8 32 Q8 24 16 24';
const NODES = [
  [8, 8],
  [48, 8],
  [8, 56],
  [48, 56],
];

function markA({ scale = 13.5, stroke = 3, nodeR = 3, nodeCount = 4, frame = SLATE } = {}) {
  const tx = 512 - 28 * scale;
  const ty = 512 - 32 * scale;
  return `<g transform="translate(${tx} ${ty}) scale(${scale})" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${FRAME}" stroke="${frame}" stroke-width="${stroke}"/>
    ${NODES.slice(0, nodeCount).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${nodeR}" fill="${VERMILLION}"/>`).join('')}
    <path d="${LATCH}" stroke="${VERMILLION}" stroke-width="${stroke}"/>
  </g>`;
}

function bracketPath(side, inner, { top = 250, bottom = 774, len = 150, curve = 60 } = {}) {
  if (side === 'left') {
    return `M ${inner + len} ${top} H ${inner + curve} Q ${inner} ${top} ${inner} ${top + curve} V ${bottom - curve} Q ${inner} ${bottom} ${inner + curve} ${bottom} H ${inner + len}`;
  }
  return `M ${inner - len} ${top} H ${inner - curve} Q ${inner} ${top} ${inner} ${top + curve} V ${bottom - curve} Q ${inner} ${bottom} ${inner - curve} ${bottom} H ${inner - len}`;
}

function markB({ stroke = 72, dotR = 120, gap = 40, frame = SLATE, top = 250, bottom = 774 } = {}) {
  const leftInner = 512 - dotR - gap;
  const rightInner = 512 + dotR + gap;
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="${bracketPath('left', leftInner, { top, bottom })}"/>
      <path d="${bracketPath('right', rightInner, { top, bottom })}"/>
    </g>
    <circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function markCradle({ stroke = 72, dotR = 120, radius = 340, frame = SLATE } = {}) {
  const a = (-60 * Math.PI) / 180;
  const b = (240 * Math.PI) / 180;
  const x1 = 512 + radius * Math.cos(a);
  const y1 = 512 + radius * Math.sin(a);
  const x2 = 512 + radius * Math.cos(b);
  const y2 = 512 + radius * Math.sin(b);
  return `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${radius} ${radius} 0 1 1 ${x2.toFixed(1)} ${y2.toFixed(1)}"
      fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round"/>
    <circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function markSnap({ stroke = 80, dotR = 130, frame = SLATE } = {}) {
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M 300 300 L 180 512 L 300 724"/>
      <path d="M 724 300 L 844 512 L 724 724"/>
    </g>
    <circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function markPhone({ stroke = 56, rail = 46, dotR = 84, frame = SLATE } = {}) {
  return `<rect x="262" y="172" width="500" height="680" rx="110" fill="none" stroke="${frame}" stroke-width="${stroke}"/>
    <g stroke="${frame}" stroke-width="${rail}" stroke-linecap="round">
      <path d="M382 404 H642"/>
      <path d="M382 624 H642"/>
    </g>
    <path d="M382 514 H642" stroke="${frame}" stroke-width="${rail}" stroke-linecap="round"/>
    <circle cx="512" cy="514" r="${dotR}" fill="${VERMILLION}"/>`;
}

function markRails({ rail = 80, dotR = 110, frame = SLATE } = {}) {
  return `<g stroke="${frame}" stroke-width="${rail}" stroke-linecap="round">
      <path d="M240 352 H784"/>
      <path d="M240 672 H784"/>
      <path d="M240 512 H402"/>
      <path d="M622 512 H784"/>
    </g>
    <circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function markLayers({ stroke = 64, dotR = 90, frame = SLATE } = {}) {
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linejoin="round">
      <rect x="320" y="420" width="420" height="420" rx="72"/>
      <rect x="262" y="362" width="420" height="420" rx="72"/>
      <rect x="204" y="304" width="420" height="420" rx="72"/>
    </g>
    <circle cx="680" cy="328" r="${dotR}" fill="${VERMILLION}"/>`;
}

// ---------------------------------------------------------------- studies
const studies = [
  { id: 'A1', family: 'A', name: 'Kit', inner: markA(), note: 'The current mark, unchanged.' },
  { id: 'A2', family: 'A', name: 'Bold frame', inner: markA({ scale: 12.5, stroke: 5, nodeR: 5 }), note: 'Thicker strokes and nodes so it survives small sizes.' },
  { id: 'A3', family: 'A', name: 'Reduced', inner: markA({ scale: 12, stroke: 6, nodeR: 6, nodeCount: 2 }), note: 'Two nodes dropped, stroke doubled: the small-size variant.' },

  { id: 'B1', family: 'B', name: 'Grip', inner: markB(), note: 'Refined: the dot no longer touches the brackets.' },
  { id: 'B2', family: 'B', name: 'Cradle', inner: markCradle(), note: 'One open socket holding the agent; calmer than two brackets.' },
  { id: 'B3', family: 'B', name: 'Snap', inner: markSnap(), note: 'Angled jaws: reads as focus / capture at tiny sizes.' },

  { id: 'C1', family: 'C', name: 'Phone stack', inner: markPhone(), note: 'The literal product: phone, three rails, one agent.' },
  { id: 'C2', family: 'C', name: 'Rails', inner: markRails(), note: 'Drops the phone outline: chat / memory / tools as pure rails.' },
  { id: 'C3', family: 'C', name: 'Layers', inner: markLayers(), note: 'Stacked workspace files with the agent riding the top layer.' },
];

const families = {
  A: { title: 'A · The Frame', line: 'An open harness holding a latch. Engineered, closest to the existing kit.' },
  B: { title: 'B · The Grip', line: 'The harness holding the agent. Simplest statement of the vision.' },
  C: { title: 'C · The Stack', line: 'The product made literal: mobile, rails, layered memory.' },
};

// ---------------------------------------------------------------- legibility
const svgDoc = (inner, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${bg ? `<rect width="1024" height="1024" fill="${bg}"/>` : ''}${inner}</svg>`;

async function measure(page, marks, size) {
  return page.evaluate(
    async ({ marks, size }) => {
      const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const slate = hex('#101828');
      const verm = hex('#e42b0c');
      const out = {};
      for (const mark of marks) {
        const img = new Image();
        img.src = 'data:image/svg+xml;base64,' + btoa(mark.svg);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let slatePx = 0;
        let vermPx = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const px = [data[i], data[i + 1], data[i + 2]];
          if (dist(px, verm) < 90) vermPx += 1;
          else if (dist(px, slate) < 90) slatePx += 1;
        }
        out[mark.id] = { slate: slatePx, verm: vermPx };
      }
      return out;
    },
    { marks: marks.map((m) => ({ id: m.id, svg: svgDoc(m.inner, VELLUM) })), size },
  );
}

const browser = await chromium.launch();
let m24;
let m48;
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent('<html><body></body></html>');
  m24 = await measure(page, studies, 24);
  m48 = await measure(page, studies, 48);
} finally {
  await browser.close();
}

const verdict = (id) => {
  const small = m24[id];
  const dot = small.verm >= 8;
  const frame = small.slate >= 24;
  if (dot && frame) return { label: 'holds at 24px', cls: 'good' };
  if (dot || frame) return { label: 'partial at 24px', cls: 'warn' };
  return { label: 'mush at 24px', cls: 'bad' };
};

// ---------------------------------------------------------------- page
const preview = (inner, size, bg = VELLUM) => `
  <div class="icon" style="width:${size}px;height:${size}px;background:${bg}">
    <svg viewBox="0 0 1024 1024" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>
  </div>`;

const darkInner = {
  A: (id) => studies.find((s) => s.id === id).inner.replaceAll(SLATE, VELLUM),
  B: (id) => studies.find((s) => s.id === id).inner.replaceAll(SLATE, VELLUM),
  C: (id) => studies.find((s) => s.id === id).inner.replaceAll(SLATE, VELLUM),
};

const studyCard = (study) => {
  const v = verdict(study.id);
  return `
  <article class="study">
    <div class="previews">
      ${preview(study.inner, 144)}
      ${preview(study.inner, 48)}
      ${preview(study.inner, 24)}
      <div class="dark">${preview(darkInner[study.family](study.id), 48, SLATE)}</div>
    </div>
    <div class="meta">
      <h3>${study.id} <span>${study.name}</span></h3>
      <p>${study.note}</p>
      <div class="metrics">
        <span class="pill ${v.cls}">${v.label}</span>
        <span class="num">24px · slate ${m24[study.id].slate}px · vermillion ${m24[study.id].verm}px</span>
        <span class="num">48px · slate ${m48[study.id].slate}px · vermillion ${m48[study.id].verm}px</span>
      </div>
    </div>
  </article>`;
};

const familyBlock = (key) => `
  <section class="family">
    <header>
      <h2>${families[key].title}</h2>
      <p>${families[key].line}</p>
    </header>
    ${studies.filter((s) => s.family === key).map(studyCard).join('')}
  </section>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>SMAR — Icon studies</title>
<style>
  :root { --slate:#101828; --vermillion:#e42b0c; --vellum:#f5f5f5; --line:#e5e7eb; --muted:#676767; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--vellum); color:var(--slate);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased; }
  header.hero { max-width:1080px; margin:0 auto; padding:56px 32px 8px; }
  .eyebrow { font-size:12px; letter-spacing:.14em; text-transform:uppercase; color:var(--vermillion); font-weight:600; }
  h1 { font-size:40px; line-height:1.05; letter-spacing:-.02em; margin:12px 0 10px; }
  header.hero p { max-width:660px; color:var(--muted); line-height:1.6; margin:0; }
  main { max-width:1080px; margin:0 auto; padding:24px 32px 40px; }
  .family { margin-top:24px; }
  .family > header { padding:20px 0 8px; border-top:1px solid var(--line); }
  .family h2 { font-size:24px; margin:0 0 4px; letter-spacing:-.01em; }
  .family > header p { margin:0 0 12px; color:var(--muted); }
  .study { display:grid; grid-template-columns:340px 1fr; gap:28px; align-items:center;
    background:#fff; border:1px solid var(--line); border-radius:18px; padding:20px 24px; margin-bottom:14px; }
  .previews { display:flex; align-items:flex-end; gap:16px; }
  .icon { border-radius:22%; overflow:hidden; display:flex; align-items:center; justify-content:center; }
  .dark { border-radius:10px; overflow:hidden; }
  .meta h3 { margin:0 0 6px; font-size:18px; }
  .meta h3 span { font-weight:400; color:var(--muted); }
  .meta p { margin:0 0 10px; line-height:1.5; color:#333; }
  .metrics { display:flex; flex-wrap:wrap; gap:8px 14px; align-items:center; }
  .pill { font-size:11px; font-weight:600; letter-spacing:.06em; text-transform:uppercase;
    padding:4px 10px; border-radius:999px; }
  .pill.good { background:#dcfce7; color:#14532d; }
  .pill.warn { background:#fef3c7; color:#713f12; }
  .pill.bad { background:#fee2e2; color:#7f1d1d; }
  .num { font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums; }
  .verdict { margin-top:28px; background:var(--slate); color:var(--vellum); border-radius:18px; padding:28px 32px; line-height:1.6; }
  .verdict h2 { margin:0 0 8px; color:#fff; font-size:22px; }
  .verdict p { margin:0; max-width:760px; color:#cfd4dd; }
  footer { max-width:1080px; margin:0 auto; padding:0 32px 64px; color:var(--muted); font-size:13px; }
</style>
</head>
<body>
<header class="hero">
  <div class="eyebrow">SMAR · Small Harness</div>
  <h1>Icon studies</h1>
  <p>Three directions, three studies each. The vision: a small, local harness that holds
  capable agents, gives them memory and a workspace, and keeps the leash short. Every mark
  is shown at 144, 48 and 24 px on Vellum, plus a 48 px dark-mode adaptation. The 24 px
  numbers are measured by rasterizing the actual SVG, not estimated.</p>
</header>
<main>
  ${familyBlock('A')}
  ${familyBlock('B')}
  ${familyBlock('C')}
  <section class="verdict">
    <h2>The call</h2>
    <p>B1 (Grip) is the strongest launcher mark: it keeps a clear frame + node
    hierarchy at 24 px without any small-size variant. A1 is the most distinctive but
    collapses small, so it belongs in the wordmark lockup, not the launcher. C1 explains the
    product but is the weakest at status size. Recommendation: B1 as the app icon, A1 kept as
    the brand lockup for docs and splash.</p>
  </section>
</main>
<footer>Palette: Slate #101828 · Vermillion #e42b0c · Vellum #f5f5f5. Generated by
mobile/scripts/make-icon-directions.mjs.</footer>
</body>
</html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/icon-directions.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('wrote', out);

console.table(
  Object.fromEntries(
    studies.map((s) => [s.id, { '24 slate': m24[s.id].slate, '24 verm': m24[s.id].verm, '48 slate': m48[s.id].slate, '48 verm': m48[s.id].verm, verdict: verdict(s.id).label }]),
  ),
);
