/**
 * Renders the AI-generated SMAR icon (design/brand/gen/smar-icon-final.png)
 * into every launcher / adaptive / splash / web icon.
 * Run: node scripts/render-icons-generated.mjs
 *
 * Unlike render-icons.mjs (which draws the kit mark as SVG), this composes the
 * raster artwork, and derives a themed monochrome layer from its luminance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ASSETS = path.resolve(import.meta.dirname, '../assets');
const SRC = path.resolve(import.meta.dirname, '../../design/brand/gen/smar-icon-final.png');
const VELLUM = '#f5f5f5';
const WHITE = '#ffffff';

const dataUrl = 'data:image/png;base64,' + fs.readFileSync(SRC).toString('base64');

function pageHtml({ size, imgSize, background = null, mono = false }) {
  return `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${background ?? 'transparent'}">
  <canvas id="c" width="${size}" height="${size}"></canvas>
  <script>
    const img = new Image();
    img.onload = () => {
      const c = document.getElementById('c');
      const ctx = c.getContext('2d');
      const s = ${imgSize};
      const x = (${size} - s) / 2;
      const y = (${size} - s) / 2;
      if (${mono}) {
        const off = document.createElement('canvas');
        off.width = ${size}; off.height = ${size};
        const octx = off.getContext('2d');
        octx.drawImage(img, x, y, s, s);
        const d = octx.getImageData(0, 0, ${size}, ${size});
        for (let i = 0; i < d.data.length; i += 4) {
          const lum = 0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
          d.data[i] = 255; d.data[i + 1] = 255; d.data[i + 2] = 255;
          d.data[i + 3] = Math.round(255 - lum);
        }
        octx.putImageData(d, 0, 0);
        ctx.drawImage(off, 0, 0);
      } else {
        ctx.drawImage(img, x, y, s, s);
      }
      document.title = 'ready';
    };
    img.src = ${JSON.stringify(dataUrl)};
  </script></body></html>`;
}

const targets = [
  // Main launcher icon (Android + iOS + store).
  { file: 'icon.png', size: 1024, imgSize: 1024 },
  // Adaptive icon layers (108dp canvas; content inside the 72dp safe zone).
  { file: 'android-icon-background.png', size: 1024, background: VELLUM, solid: true },
  { file: 'android-icon-foreground.png', size: 1024, imgSize: 1024 },
  // Themed (monochrome) icon derived from the artwork's luminance.
  { file: 'android-icon-monochrome.png', size: 1024, imgSize: 1024, mono: true },
  // Native splash mark.
  { file: 'splash-icon.png', size: 512, imgSize: 232, background: WHITE },
  // Web favicon.
  { file: 'favicon.png', size: 64, imgSize: 64 },
  // Console previews (not referenced by the app).
  { file: '../../design/brand/gen/icon-512.png', size: 512, imgSize: 512 },
  { file: '../../design/brand/gen/icon-192.png', size: 192, imgSize: 192 },
  { file: '../../design/brand/gen/icon-48.png', size: 48, imgSize: 48 },
  { file: '../../design/brand/gen/icon-24.png', size: 24, imgSize: 24 },
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const target of targets) {
    await page.setViewportSize({ width: target.size, height: target.size });
    const html = target.solid
      ? `<html><body style="margin:0;width:${target.size}px;height:${target.size}px;background:${target.background}"></body></html>`
      : pageHtml(target);
    await page.setContent(html);
    if (!target.solid) await page.waitForFunction(() => document.title === 'ready');
    const file = path.resolve(ASSETS, target.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: !target.background });
    console.log(`${target.file}: ${target.size}x${target.size} (${fs.statSync(file).size} bytes)`);
  }
} finally {
  await browser.close();
}
