/**
 * Grip direction refinement: four harness variations + the baseline, shown at
 * 160/48/24/16 px with a measured small-size legibility check.
 * Writes design/brand/logo-grip-studies.html
 *
 * Run: node scripts/make-grip-studies.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';

function bracketPath(side, inner, { top = 250, bottom = 774, len = 150, curve = 60 } = {}) {
  if (side === 'left') {
    return `M ${inner + len} ${top} H ${inner + curve} Q ${inner} ${top} ${inner} ${top + curve} V ${bottom - curve} Q ${inner} ${bottom} ${inner + curve} ${bottom} H ${inner + len}`;
  }
  return `M ${inner - len} ${top} H ${inner - curve} Q ${inner} ${top} ${inner} ${top + curve} V ${bottom - curve} Q ${inner} ${bottom} ${inner - curve} ${bottom} H ${inner - len}`;
}

function grip({ stroke = 72, dotR = 120, gap = 40, frame = SLATE, top = 250, bottom = 774, len = 150 } = {}) {
  const l = 512 - dotR - gap;
  const r = 512 + dotR + gap;
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="${bracketPath('left', l, { top, bottom, len })}"/>
      <path d="${bracketPath('right', r, { top, bottom, len })}"/>
    </g><circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function clasp({ stroke = 84, dotR = 128, gap = 26, frame = SLATE } = {}) {
  return grip({ stroke, dotR, gap, frame, top: 232, bottom: 792, len: 120 });
}

function carabiner({ stroke = 72, dotR = 118, frame = SLATE } = {}) {
  const rx = 250;
  const ry = 330;
  const a = (15 * Math.PI) / 180;
  const x = 512 + rx * Math.cos(a);
  const y1 = 512 + ry * Math.sin(a);
  const y2 = 512 - ry * Math.sin(a);
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round">
      <path d="M ${x.toFixed(1)} ${y1.toFixed(1)} A ${rx} ${ry} 0 1 0 ${x.toFixed(1)} ${y2.toFixed(1)}"/>
      <path d="M ${x.toFixed(1)} ${y2.toFixed(1)} L ${x.toFixed(1)} ${y1.toFixed(1)}"/>
    </g><circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function buckle({ stroke = 76, dotR = 122, gap = 34, frame = SLATE } = {}) {
  const l = 512 - dotR - gap;
  const r = 512 + dotR + gap;
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="${bracketPath('left', l)}"/>
      <path d="${bracketPath('right', r)}"/>
      <path d="M ${r} 512 H ${r - 56}"/>
    </g><circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

function claw({ stroke = 76, dotR = 122, gap = 34, frame = SLATE } = {}) {
  const l = 512 - dotR - gap;
  return `<g fill="none" stroke="${frame}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="${bracketPath('left', l)}"/>
      <path d="M ${512 + dotR + gap} 268 Q ${512 + dotR + gap + 150} 512 ${512 + dotR + gap} 756"/>
    </g><circle cx="512" cy="512" r="${dotR}" fill="${VERMILLION}"/>`;
}

const studies = [
  { id: 'G1', name: 'Grip (baseline)', inner: grip(), note: 'What won the first legibility pass.' },
  { id: 'G2', name: 'Clasp', inner: clasp(), note: 'Thicker stroke, tighter gap, shorter braces: a buckle closing on the node.' },
  { id: 'G3', name: 'Carabiner', inner: carabiner(), note: 'A real harness part: oval frame, gate, node inside.' },
  { id: 'G4', name: 'Buckle', inner: buckle(), note: 'Adds a tongue on the right brace: reads as a fastener, not just brackets.' },
  { id: 'G5', name: 'Claw', inner: claw(), note: 'One solid brace, one open claw: asymmetric grip.' },
];

const svgDoc = (inner, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${bg ? `<rect width="1024" height="1024" fill="${bg}"/>` : ''}${inner}</svg>`;

async function measure(page, size) {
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
    { marks: studies.map((m) => ({ id: m.id, svg: svgDoc(m.inner, VELLUM) })), size },
  );
}

const browser = await chromium.launch();
let m16;
let m24;
let m48;
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent('<html><body></body></html>');
  m16 = await measure(page, 16);
  m24 = await measure(page, 24);
  m48 = await measure(page, 48);
} finally {
  await browser.close();
}

const preview = (inner, size, bg = VELLUM) => `
  <div class="icon" style="width:${size}px;height:${size}px;background:${bg}">
    <svg viewBox="0 0 1024 1024" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>
  </div>`;

const card = (s) => `
  <article class="study">
    <div class="previews">
      ${preview(s.inner, 144)}
      ${preview(s.inner, 48)}
      ${preview(s.inner, 24)}
      ${preview(s.inner, 16)}
    </div>
    <div class="meta">
      <h3>${s.id} <span>${s.name}</span></h3>
      <p>${s.note}</p>
      <div class="nums">24px · slate ${m24[s.id].slate} · verm ${m24[s.id].verm}
        &nbsp;|&nbsp; 16px · slate ${m16[s.id].slate} · verm ${m16[s.id].verm}
        &nbsp;|&nbsp; 48px · slate ${m48[s.id].slate} · verm ${m48[s.id].verm}</div>
    </div>
  </article>`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><title>SMAR — Grip refinement</title>
<style>
  :root { --slate:#101828; --vermillion:#e42b0c; --vellum:#f5f5f5; --line:#e5e7eb; --muted:#676767; }
  body { margin:0; background:var(--vellum); color:var(--slate);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { max-width:1000px; margin:0 auto; padding:48px 32px 12px; }
  h1 { font-size:34px; letter-spacing:-.02em; margin:8px 0 6px; }
  .eyebrow { color:var(--vermillion); font-size:12px; font-weight:600; letter-spacing:.14em; text-transform:uppercase; }
  header p { color:var(--muted); max-width:680px; line-height:1.6; margin:0; }
  main { max-width:1000px; margin:0 auto; padding:16px 32px 64px; }
  .study { display:grid; grid-template-columns:330px 1fr; gap:24px; align-items:center;
    background:#fff; border:1px solid var(--line); border-radius:16px; padding:18px 22px; margin-bottom:12px; }
  .previews { display:flex; align-items:flex-end; gap:14px; }
  .icon { border-radius:22%; overflow:hidden; display:flex; align-items:center; justify-content:center; }
  h3 { margin:0 0 4px; font-size:17px; } h3 span { font-weight:400; color:var(--muted); }
  .meta p { margin:0 0 8px; color:#333; line-height:1.5; }
  .nums { font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums; }
</style></head>
<body>
<header>
  <div class="eyebrow">SMAR · Small Harness</div>
  <h1>Grip refinement round</h1>
  <p>One direction, five studies. The harness metaphor taken seriously: braces, a clasp,
  a carabiner, a buckle, a claw. Numbers are measured from the rasterized SVG at each size.</p>
</header>
<main>${studies.map(card).join('')}</main>
</body></html>`;

const out = path.resolve(import.meta.dirname, '../../design/brand/logo-grip-studies.html');
fs.writeFileSync(out, html);
console.log('wrote', out);
console.table(
  Object.fromEntries(
    studies.map((s) => [s.id, { '16 slate': m16[s.id].slate, '16 verm': m16[s.id].verm, '24 slate': m24[s.id].slate, '24 verm': m24[s.id].verm, '48 slate': m48[s.id].slate, '48 verm': m48[s.id].verm }]),
  ),
);
