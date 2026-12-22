#!/usr/bin/env node
/**
 * Deterministic Visual Regression & Console Smoke Test (`golden-check.mjs`):
 * - Zero extra npm dependencies (uses ephemeral Vite server + system Chrome headless via CDP + WebGPU)
 * - Opens `/?fixTime=<sec>&hideUi&dpr=1` for pixel-identical deterministic frames
 * - Fails on any browser console error or uncaught page error
 * - Saves (`--update`) or compares (exact RMSE & max-channel diff via in-browser Canvas2D) against `docs/golden/<name>.png`
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchBrowser, serverUrl } from './lib/browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    name: 'default',
    fixTime: '2.5',
    width: 1280,
    height: 720,
    query: '',
    maxRmse: 2.0,
    update: false,
    json: false,
    chrome: undefined,
  };
  const next = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name') opts.name = next(i++, a);
    else if (a === '--fix-time') opts.fixTime = next(i++, a);
    else if (a === '--width') opts.width = Number(next(i++, a));
    else if (a === '--height') opts.height = Number(next(i++, a));
    else if (a === '--query') opts.query = next(i++, a);
    else if (a === '--max-rmse') opts.maxRmse = Number(next(i++, a));
    else if (a === '--chrome') opts.chrome = next(i++, a);
    else if (a === '--update') opts.update = true;
    else if (a === '--json') opts.json = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const goldenDir = resolve(ROOT, 'docs/golden');
  const goldenPath = join(goldenDir, `${opts.name}.png`);

  let server;
  let browser;
  let exitCode = 1;

  try {
    server = await createServer({
      root: ROOT,
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'silent',
    });
    await server.listen();
    browser = await launchBrowser({ chrome: opts.chrome, width: opts.width, height: opts.height });
    const { errors } = browser;

    const extra = opts.query ? `&${opts.query.replace(/^\?/, '')}` : '';
    const url = `${serverUrl(server)}?fixTime=${opts.fixTime}&hideUi&dpr=1${extra}`;
    await browser.open(url);
    await browser.waitReady();
    const currentPng = await browser.screenshot();

    let comparison = null;
    if (opts.update || !existsSync(goldenPath)) {
      mkdirSync(goldenDir, { recursive: true });
      writeFileSync(goldenPath, currentPng);
      comparison = { mode: 'saved', path: goldenPath, bytes: currentPng.length };
    } else {
      const result = await browser.evaluate(
        async (reference, current) => {
          const load = (b64) =>
            new Promise((res, rej) => {
              const img = new Image();
              img.onload = () => res(img);
              img.onerror = rej;
              img.src = `data:image/png;base64,${b64}`;
            });
          const [a, b] = await Promise.all([load(reference), load(current)]);
          const w = a.width,
            h = a.height;
          if (w !== b.width || h !== b.height) return { sizeMismatch: true, rmse: 255, maxDiff: 255 };
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(a, 0, 0);
          const dA = ctx.getImageData(0, 0, w, h).data;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(b, 0, 0);
          const dB = ctx.getImageData(0, 0, w, h).data;
          let sumSq = 0,
            maxDiff = 0;
          for (let i = 0; i < dA.length; i += 4) {
            for (let k = 0; k < 3; k++) {
              const diff = Math.abs(dA[i + k] - dB[i + k]);
              if (diff > maxDiff) maxDiff = diff;
              sumSq += diff * diff;
            }
          }
          const rmse = Math.sqrt(sumSq / ((dA.length / 4) * 3));
          return { sizeMismatch: false, rmse: +rmse.toFixed(4), maxDiff };
        },
        readFileSync(goldenPath).toString('base64'),
        currentPng.toString('base64')
      );
      comparison = { mode: 'compared', path: goldenPath, ...result };
    }

    const ok =
      errors.length === 0 &&
      (comparison.mode === 'saved' || (!comparison.sizeMismatch && comparison.rmse <= opts.maxRmse));

    const report = { ok, url, errors, comparison };
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[golden-check] ${ok ? 'PASS' : 'FAIL'} · ${opts.name} (${comparison.mode})`);
      if (comparison.mode === 'compared') {
        console.log(
          `  RMSE: ${comparison.rmse} (limit <= ${opts.maxRmse}) · maxDiff: ${comparison.maxDiff}`
        );
      } else {
        console.log(`  Saved golden screenshot -> ${goldenPath} (${comparison.bytes} bytes)`);
      }
      if (errors.length > 0) {
        console.error('  Console/Page Errors:', errors);
      }
    }

    exitCode = ok ? 0 : 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: message }));
    } else {
      console.error(`[golden-check] ERROR: ${message}`);
    }
  } finally {
    await browser?.close();
    await server?.close();
  }
  process.exit(exitCode);
}

void main();
