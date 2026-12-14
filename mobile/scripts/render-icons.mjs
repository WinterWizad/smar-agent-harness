/**
 * Renders the SMAR brand mark into every launcher / adaptive / splash / web icon.
 * Run: node scripts/render-icons.mjs
 *
 * The mark: two harness hooks joined by the agent node. Palette from the brand
 * kit: Slate #101828, Vermillion #e42b0c, Vellum #f5f5f5.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const SLATE = '#101828';
const VERMILLION = '#e42b0c';
const VELLUM = '#f5f5f5';
const WHITE = '#ffffff';

// Mark authored in the brand kit's 80-unit box (design/assets/logo/*.svg).
const KIT_FRAME = 'M20 20 h30 v40 h-30 z M20 20 h10 M20 60 h10 M50 20 h-10 M50 60 h-10';
const KIT_FRAME_SIMPLE = 'M20 20 h30 v40 h-30 z';
const KIT_LATCH = 'M30 42 Q42 42 42 52 Q42 62 30 62 Q18 62 18 52 Q18 42 30 42';
const KIT_NODES = [
  [20, 20],
  [50, 20],
  [20, 60],
  [50, 60],
];

function markSvg({ scale = 14, frameColor = SLATE, nodeColor = VERMILLION, simple = false } = {}) {
  const tx = 512 - 35 * scale;
  const ty = 512 - 41 * scale;
  return `<g transform="translate(${tx} ${ty}) scale(${scale})" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${simple ? KIT_FRAME_SIMPLE : KIT_FRAME}" stroke="${frameColor}" stroke-width="4"/>
    ${KIT_NODES.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="${nodeColor}"/>`).join('')}
    <path d="${KIT_LATCH}" stroke="${nodeColor}" stroke-width="4"/>
  </g>`;
}

function svgDocument(size, { background = null, ...markOptions } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    ${background ? `<rect width="1024" height="1024" fill="${background}"/>` : ''}
    ${markSvg(markOptions)}
  </svg>`;
}

const ASSETS = path.resolve(import.meta.dirname, '../assets');

const targets = [
  // Main launcher icon (Android + iOS + store).
  { file: 'icon.png', size: 1024, background: VELLUM, scale: 14 },
  // Adaptive icon layers (108dp canvas; content inside the 72dp safe zone).
  { file: 'android-icon-background.png', size: 1024, background: VELLUM, mark: false },
  { file: 'android-icon-foreground.png', size: 1024, background: null, scale: 10.5 },
  // Themed (monochrome) icon: simplified so it survives the system tint.
  { file: 'android-icon-monochrome.png', size: 1024, background: null, scale: 10.5, frameColor: WHITE, nodeColor: WHITE, simple: true },
  // Native splash mark on the transparent splash background.
  { file: 'splash-icon.png', size: 512, background: null, scale: 10 },
  // Web favicon.
  { file: 'favicon.png', size: 64, background: VELLUM, scale: 18 },
  // Console preview (not referenced by the app).
  { file: '../../design/brand/icon-final-preview.png', size: 512, background: VELLUM, scale: 14 },
];

function pngSize(file) {
  const bytes = fs.readFileSync(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const target of targets) {
    await page.setViewportSize({ width: target.size, height: target.size });
    const svg = target.mark === false
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${target.size}" height="${target.size}" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="${target.background}"/></svg>`
      : svgDocument(target.size, {
          background: target.background,
          scale: target.scale,
          frameColor: target.frameColor,
          nodeColor: target.nodeColor,
          simple: target.simple,
        });
    await page.setContent(
      `<html><body style="margin:0;padding:0;background:transparent">${svg}</body></html>`,
    );
    const file = path.resolve(ASSETS, target.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: target.background === null });
    const { width, height } = pngSize(file);
    console.log(`${target.file}: ${width}x${height} (${fs.statSync(file).size} bytes)`);
  }
} finally {
  await browser.close();
}
