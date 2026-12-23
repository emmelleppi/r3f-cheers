#!/usr/bin/env node
/**
 * Smoke test of the served production build (`dist/` through `vite preview`):
 * no development tools in the files, public query flags, the message without WebGPU, the profiler, static files and failed requests.
 * Run it with `pnpm smoke:release`, which builds first.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { launchBrowser, serverUrl } from './lib/browser.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const DEV_TOOLS = /tweakpane|tp-dfwv|\[DebugGui\]/i;

let failed = 0;
function report(name, problems) {
  if (problems.length > 0) failed++;
  console.log(`  ${problems.length > 0 ? 'FAIL' : 'PASS'}  ${name}`);
  for (const problem of problems) console.error(`        -> ${problem}`);
}

const server = await preview({
  root: ROOT,
  preview: { host: '127.0.0.1', port: 0 },
  logLevel: 'silent',
});
const base = serverUrl(server);
let browser;
try {
  report('no development tools in dist', findDevTools());
  report('files linked by index.html are served', await findMissingFiles());

  browser = await launchBrowser({ width: 960, height: 540 });

  const plain = await visit('');
  report('default page', [
    ...plain.problems,
    ...expect(plain, { api: 'webgpu', hud: null, canvas: [960, 540] }),
  ]);
  report('social previews and app icons', await browser.evaluate(checkMetadata));
  const stats = await visit('?stats');
  report('?stats', [...stats.problems, ...expect(stats, { api: 'webgpu', hud: 'Three WebGPU' })]);
  const slow = await visit('?quality=low');
  report('?quality=low', [...slow.problems, ...expect(slow, { api: 'webgpu', canvas: [960, 540] })]);
  report('scene controls and drink selection', await testDrinks());
  report('Slurm alias and post effects', await testPost());
  report('?profile', await testProfiler());
  for (const query of ['?dpr=0.5', '?dpr=1&scale=0.5']) {
    const half = await visit(query);
    report(query, [...half.problems, ...expect(half, { canvas: [480, 270] })]);
  }
  const dev = await visit('?debug&hideUi&fixTime=2.5');
  report('development flags are ignored', [
    ...dev.problems,
    ...expect(dev, { hud: null, gui: false, controls: true }),
  ]);

  const restoreGpu = await browser.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });
  });
  const noGpu = await visit('?stats');
  await restoreGpu();
  report('browser without WebGPU', [
    ...noGpu.problems.filter((problem) => !/WebGPU|fallback|uniform/i.test(problem)),
    ...expect(noGpu, { fallback: true }),
  ]);
  console.log(failed ? `\n[smoke:release] ${failed} failed.` : '\n[smoke:release] all passed.');
} catch (err) {
  failed++;
  console.error('[smoke:release] ERROR:', err);
} finally {
  await browser?.close();
  await server.close();
}
process.exit(failed ? 1 : 0);

function findDevTools() {
  const files = readdirSync(DIST, { recursive: true }).filter((name) => /\.(js|css|html)$/.test(name));
  return files.flatMap((name) => {
    const match = readFileSync(join(DIST, name), 'utf8').match(DEV_TOOLS);
    return match ? [`"${match[0]}" in ${name}`] : [];
  });
}

async function findMissingFiles() {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const paths = new Set(Array.from(html.matchAll(/(?:href|src|content)="(\/[^"]+)"/g), (m) => m[1]));
  const problems = paths.size > 0 ? [] : ['No local files found in index.html'];
  for (const path of paths) {
    const res = await fetch(new URL(path, base));
    // A missing file falls back to index.html with status 200.
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || type.includes('text/html')) problems.push(`${path}: ${res.status} ${type}`);
  }
  return problems;
}

async function checkMetadata() {
  const problems = [];
  const meta = (key) => document.querySelector(`meta[name="${key}"],meta[property="${key}"]`)?.content;
  const canonical = document.querySelector('link[rel="canonical"]').href;
  const artwork = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
  const manifest = await (await fetch(document.querySelector('link[rel="manifest"]').href)).json();
  const match = (key, ...values) => {
    if (!values[0] || new Set(values).size !== 1) problems.push(`Missing or inconsistent ${key}`);
  };
  match('URL', canonical, meta('og:url'), artwork.url);
  match('name', manifest.name, artwork.name, meta('application-name'), meta('og:site_name'));
  match('title', document.title, meta('og:title'), meta('twitter:title'));
  match(
    'description',
    meta('description'),
    meta('og:description'),
    meta('twitter:description'),
    artwork.description,
    manifest.description
  );
  match('image', artwork.image, meta('og:image'), meta('twitter:image'));
  match('alt text', meta('og:image:alt'), meta('twitter:image:alt'));

  const image = new URL(artwork.image);
  match('image host', image.origin, new URL(canonical).origin);
  const checkSize = async (src, sizes) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    match(src, sizes, `${img.naturalWidth}x${img.naturalHeight}`);
  };
  const dimensions = `${meta('og:image:width')}x${meta('og:image:height')}`;
  match('card dimensions', dimensions, '1200x630');
  await checkSize(image.pathname + image.search, dimensions);
  for (const link of document.querySelectorAll(
    'link[rel$="icon"][type="image/png"],link[rel="apple-touch-icon"]'
  )) {
    await checkSize(link.href, link.sizes.value);
  }
  for (const icon of manifest.icons) await checkSize(icon.src, icon.sizes);
  return problems;
}

/** Opens a page, lets it run and collects its visible state, together with what must never happen. */
async function visit(query) {
  await browser.open(base + query);
  await browser.waitReady();
  const state = await browser.evaluate(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await wait(1200); // the HUD refreshes twice per second
    const canvas = document.querySelector('#app-canvas');
    const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', {
      willReadFrequently: true,
    });
    const capture = async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      copy.drawImage(canvas, 0, 0);
      return copy.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const first = await capture();
    await wait(300);
    const second = await capture();
    let min = 255;
    let max = 0;
    let changed = 0;
    for (let i = 1; i < first.length; i += 4) {
      min = Math.min(min, first[i]);
      max = Math.max(max, first[i]);
      if (Math.abs(first[i] - second[i]) > 10) changed++;
    }
    const controls = document.querySelector('#controls');
    return {
      canvas: [canvas.width, canvas.height],
      contrast: max - min,
      moving: changed > first.length / 4 / 1000,
      hud: document.querySelector('.stats-hud')?.textContent.split(' | ')[0] ?? null,
      gui: !!document.querySelector('.tp-dfwv'),
      controls: !!controls && getComputedStyle(controls).display !== 'none',
      fallback: !!document.querySelector('.engine-fallback'),
      failedRequests: performance
        .getEntriesByType('resource')
        .filter((entry) => entry.responseStatus >= 400)
        .map((entry) => entry.name),
      external: performance
        .getEntriesByType('resource')
        .filter((entry) => entry.name.startsWith('http') && !entry.name.startsWith(location.origin))
        .map((entry) => entry.name),
    };
  });
  state.api = await browser.graphicsApi();

  const problems = [...browser.errors];
  if (state.fallback) problems.push('The fallback screen is visible');
  if (state.contrast < 50) problems.push(`Nearly uniform frame, contrast ${state.contrast}`);
  for (const url of state.failedRequests) problems.push(`Failed request: ${url}`);
  for (const url of state.external) problems.push(`External request: ${url}`);
  return { ...state, problems };
}

/** Start on beer and switch between dry and chilled bottles. */
async function testDrinks() {
  const problems = await browser.evaluate(async () => {
    const errors = [];
    const intro = document.querySelector('#preloader');
    if (intro.getAttribute('aria-valuenow') !== '100' || getComputedStyle(intro).visibility !== 'hidden')
      errors.push('The loading screen did not finish');
    if (document.querySelector('#controls :is(.guide, .help, .draw, .reset, .caption, .post)'))
      errors.push('Unexpected controls on the main screen');
    const logo = document.querySelector('#credits [aria-label="Marco Ludovico Perego"] canvas');
    if (!logo?.offsetWidth) errors.push('Missing signature');
    else {
      // The canvas can be present even if the worker bundle failed to load.
      const print = new OffscreenCanvas(96, 64).getContext('2d');
      print.drawImage(logo, 0, 0, 96, 64);
      const pixels = print.getImageData(0, 0, 96, 64).data;
      let letters = 0;
      let highlights = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 200) continue;
        letters++;
        if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 180) highlights++;
      }
      if (letters < 1000 || highlights < 5) errors.push('Missing lettering or gloss');
    }
    for (const url of [
      'https://x.com/mlperego',
      'https://www.linkedin.com/in/marco-ludovico-perego-36a521230/',
    ]) {
      const link = document.querySelector(`#credits a[href="${url}"]`);
      if (!link || link.offsetWidth < 44 || link.offsetHeight < 44 || !link.ariaLabel)
        errors.push(`Missing or undersized social link: ${url}`);
    }
    const sound = document.querySelector('.tools .sound');
    const initial = sound.getAttribute('aria-pressed');
    sound.click();
    await Promise.resolve();
    if (sound.getAttribute('aria-pressed') === initial) errors.push('Sound did not toggle');
    sound.click();
    const models = () => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.glb'));
    if (models().length !== 1 || !models()[0].name.endsWith('/bottle.glb')) {
      errors.push('Expected only the beer model at startup');
    }
    const group = document.querySelector('.drinks');
    if (group.querySelectorAll('button .cap').length !== 6) errors.push('Missing bottle caps');
    for (const [title, name] of [
      ['Red wine', 'wine'],
      ['Sparkling water', 'water'],
      ['Pirate grog', 'grog'],
      ['Slurm', 'slurm'],
      ['Cola', 'cola'],
      ['Beer', 'beer'],
    ]) {
      const button = group.querySelector(`button[title="${title}"]`);
      button.click();
      const deadline = performance.now() + 10000;
      while (group.hasAttribute('aria-busy') && performance.now() < deadline)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      if (
        new URL(location.href).searchParams.get('drink') !== name ||
        button.getAttribute('aria-pressed') !== 'true' ||
        group.querySelectorAll('[aria-pressed="true"]').length !== 1
      )
        errors.push(`Failed to switch to ${name}`);
    }
    if (models().length !== 6) errors.push('Expected one download per model');
    if (intro.getAttribute('aria-valuenow') !== '100') errors.push('Model changes restarted the loader');
    return errors;
  });
  return [...problems, ...browser.errors];
}

/** Exercise the real render path: the color controls must change pixels and reset. */
async function testPost() {
  const { problems } = await visit('?post&drink=slurp&quality=low');
  const errors = await browser.evaluate(async () => {
    const panel = document.querySelector('.post');
    if (!panel || panel.hidden) return ['Missing post effects'];
    const errors = [];
    if (!document.querySelector('.drinks button[aria-label="Slurm"][aria-pressed="true"]'))
      errors.push('Legacy drink link failed');
    const canvas = document.querySelector('#app-canvas');
    const copy = new OffscreenCanvas(48, 27).getContext('2d', { willReadFrequently: true });
    const brightness = async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      copy.drawImage(canvas, 0, 0, 48, 27);
      const pixels = copy.getImageData(0, 0, 48, 27).data;
      let total = 0;
      for (let i = 1; i < pixels.length; i += 4) total += pixels[i];
      return total / (48 * 27);
    };
    const original = await brightness();
    panel.querySelector('.groups button:nth-child(2)').click();
    const exposure = panel.querySelector('[name="exposure"]');
    exposure.value = '0.2';
    exposure.dispatchEvent(new Event('input'));
    if ((await brightness()) > original * 0.8) errors.push('Exposure did not darken the image');
    panel.querySelector('.bypass').click();
    if ((await brightness()) < original * 0.8) errors.push('Bypass did not disable grading');
    panel.querySelector('.restore').click();
    if (exposure.value !== '1' || Math.abs((await brightness()) - original) > 10)
      errors.push('Reset did not restore the image');
    panel.querySelector('.dismiss').click();
    if (!panel.hidden) errors.push('Panel did not close');
    return errors;
  });
  return [...problems, ...errors, ...browser.errors];
}

/** Runs the whole test of the production profiler and reads what it wrote. */
async function testProfiler() {
  const { problems } = await visit('?profile&quality=low');
  const report = await browser.evaluate(async () => {
    const output = document.querySelector('.profiler__report');
    const button = [...document.querySelectorAll('.profiler button')].find(
      (b) => b.textContent === 'Run test'
    );
    if (!button) return 'The panel is missing';
    button.click();
    for (let i = 0; i < 240 && !/total|failed/.test(output.textContent); i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return output.textContent;
  });
  const missing = ['rest ', 'shaken ', 'Liquid ', 'Inside (rays) ', 'total ', 'quality=low'];
  return [
    ...problems,
    ...missing.filter((text) => !report.includes(text)).map((text) => `"${text}" not in: ${report}`),
  ];
}

function expect(state, expected) {
  return Object.entries(expected)
    .filter(([key, value]) => JSON.stringify(state[key]) !== JSON.stringify(value))
    .map(
      ([key, value]) => `${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(state[key])}`
    );
}
