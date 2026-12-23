#!/usr/bin/env node
/** Render the six drinks against the same backdrop and export the launcher icons. */
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBrowser, serverUrl } from './lib/browser.mjs';

const drinks = ['beer', 'cola', 'water', 'wine', 'grog', 'slurm'];
const spacing = 178;
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' });
let browser;
try {
  await server.listen();
  browser = await launchBrowser({ width: 1200, height: 630 });
  const shots = [];
  for (const [i, drink] of drinks.entries()) {
    await browser.open(`${serverUrl(server)}?fixTime=2.5&hideUi&dpr=1.5&quality=high&drink=${drink}`);
    await browser.waitReady();
    if ((await browser.graphicsApi()) !== 'webgpu') throw new Error('WebGPU required');
    // Shift the lens, leaving the screen-space background and lighting in place.
    await browser.evaluate(
      async (x) => {
        const { camera } = window.bottle.backend.cameraRig;
        const w = innerWidth * 0.94;
        const h = innerHeight * 0.94;
        camera.setViewOffset(
          w,
          h,
          (w - innerWidth) / 2 - x,
          (h - innerHeight) / 2 - 44,
          innerWidth,
          innerHeight
        );
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      },
      (i - (drinks.length - 1) / 2) * spacing
    );
    shots.push((await browser.screenshot()).toString('base64'));
    if (browser.errors.length) throw new Error(browser.errors.join('\n'));
  }
  await browser.evaluate(compose, shots, spacing);
  const card = await browser.screenshot();
  const icons = await browser.evaluate(renderIcons);
  if (browser.errors.length) throw new Error(browser.errors.join('\n'));
  writeFileSync(new URL('../public/og-image.png', import.meta.url), card);
  for (const [name, png] of Object.entries(icons)) {
    writeFileSync(new URL(`../public/${name}.png`, import.meta.url), Buffer.from(png, 'base64'));
  }
  console.log('[og:update] Updated the 1200×630 card, favicons and home screen icons.');
} finally {
  await browser?.close();
  await server.close();
}

async function compose(shots, spacing) {
  window.engine.stopLoop();
  for (const [i, shot] of shots.entries()) {
    const img = new Image();
    img.src = `data:image/png;base64,${shot}`;
    await img.decode();
    img.style.position = 'absolute';
    img.style.inset = '0';
    // Blend adjacent shadows in the gap between the bottles.
    if (i) {
      const edge = innerWidth / 2 + (i - shots.length / 2) * spacing;
      img.style.maskImage = `linear-gradient(to right, transparent ${edge - 18}px, black ${edge + 18}px)`;
    }
    document.body.append(img);
  }
  const title = document.createElement('div');
  title.className = 'wordmark';
  title.textContent = title.dataset.text = document.querySelector(
    'meta[name="application-name"]'
  ).content;
  title.style.cssText = 'font-size: 98px; margin: 51px auto 0; transform: rotate(-5deg)';
  document.body.append(title);
  await document.fonts.load('98px Shrikhand');
}

async function renderIcons() {
  const cap = new Image();
  cap.src = '/favicon.svg';
  await cap.decode();
  const icons = {};
  for (const size of [16, 32, 180, 192, 512]) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const home = size >= 180;
    if (home) {
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--sun');
      ctx.fillRect(0, 0, size, size);
    }
    // Android may crop a maskable icon to a circle of diameter 80%.
    const pad = home ? Math.ceil(size * 0.1) : 0;
    // Downsample in halves so even the 16px icon averages every sample.
    const side = size - pad * 2;
    const large = new OffscreenCanvas(side * 4, side * 4);
    const half = new OffscreenCanvas(side * 2, side * 2);
    large.getContext('2d').drawImage(cap, 0, 0, large.width, large.height);
    half.getContext('2d').drawImage(large, 0, 0, half.width, half.height);
    ctx.drawImage(half, pad, pad, side, side);
    const name = size === 180 ? 'apple-touch-icon' : `${home ? 'icon' : 'favicon'}-${size}`;
    icons[name] = canvas.toDataURL().split(',')[1];
  }
  return icons;
}
