#!/usr/bin/env node
/**
 * Regenerates `public/og-image.png` (1200x630) and `public/apple-touch-icon.png` (180x180)
 * from a live deterministic WebGPU capture of the active scene (`?fixTime=2.5&hideUi&dpr=1`).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const GOLDEN_SCRIPT = resolve(__dirname, 'golden-check.mjs');
const GOLDEN_IMG = resolve(ROOT, 'docs/golden/og-capture.png');
const OG_OUT = resolve(ROOT, 'public/og-image.png');
const ICON_OUT = resolve(ROOT, 'public/apple-touch-icon.png');

const extraArgs = process.argv.slice(2);

// 1. Capture exact 1200x630 WebGPU screenshot via golden-check
execFileSync(
  process.execPath,
  [
    GOLDEN_SCRIPT,
    '--name',
    'og-capture',
    '--width',
    '1200',
    '--height',
    '630',
    '--update',
    ...extraArgs,
  ],
  { stdio: 'inherit', cwd: ROOT }
);

if (!existsSync(GOLDEN_IMG)) {
  console.error('[og:update] Capture failed: missing docs/golden/og-capture.png');
  process.exit(1);
}

copyFileSync(GOLDEN_IMG, OG_OUT);
copyFileSync(GOLDEN_IMG, ICON_OUT);

// 2. Center-crop square 180x180 Apple touch icon on macOS using built-in `sips`
if (process.platform === 'darwin') {
  execFileSync('sips', ['-c', '630', '630', ICON_OUT], { stdio: 'ignore' });
  execFileSync('sips', ['-z', '180', '180', ICON_OUT], { stdio: 'ignore' });
}

console.log(`[og:update] Updated ${OG_OUT} (1200x630) and ${ICON_OUT} (180x180).`);
