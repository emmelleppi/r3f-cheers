import type { InputManager } from '@input/InputManager';
import { height, LiquidLettering, margin, width } from './LiquidLettering';
import './credits.css';

export function createCredits() {
  const footer = document.createElement('footer');
  footer.id = 'credits';
  footer.innerHTML = `<div class="signature" role="img" aria-label="Marco Ludovico Perego">
      <canvas aria-hidden="true"></canvas>
    </div>
    <nav class="socials" aria-label="Social links">
      <a href="https://x.com/mlperego" target="_blank" rel="noopener noreferrer" aria-label="X (Twitter)" title="X (Twitter)">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"/></svg>
      </a>
      <a href="https://www.linkedin.com/in/marco-ludovico-perego-36a521230/" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn" title="LinkedIn">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.065 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>
      </a>
    </nav>`;
  const canvas = footer.querySelector('canvas')!;
  const resolution = 2 / 3;
  canvas.width = (width + margin * 2) * resolution;
  canvas.height = (height + margin * 2) * resolution;
  const lettering = new LiquidLettering();
  const worker = new Worker(new URL('./signature.worker.ts', import.meta.url), { type: 'module' });
  const output = canvas.transferControlToOffscreen();
  worker.postMessage({ output, resolution }, [output]);

  // Keep at most one frame in flight. If the printer falls behind, send the latest
  // pose when it finishes, including the final frame when the springs go to sleep.
  let busy = false;
  let pending = false;
  const paint = () => {
    pending = busy;
    if (busy) return;
    busy = true;
    worker.postMessage(lettering.points);
  };
  worker.onmessage = () => {
    busy = false;
    if (pending) paint();
  };
  paint();
  let left = 0,
    top = 0,
    scale = 1;
  let x = -1000,
    y = -1000,
    vx = 0,
    vy = 0;
  return {
    footer,
    dispose() {
      worker.terminate();
    },
    resize() {
      const rect = canvas.getBoundingClientRect();
      left = rect.left;
      top = rect.top;
      scale = (width + margin * 2) / rect.width;
      x = y = -1000;
      vx = vy = 0;
    },
    // Sample the scene's pointer without blocking a bottle dragged past the logo.
    update(dt: number, input: InputManager, reduced: boolean) {
      if (!input.hasMoved) return;
      const px = (input.pixel.x - left) * scale - margin;
      const py = (input.pixel.y - top) * scale - margin;
      if (x > -150 && y > -150 && x < width + 150 && y < height + 150) {
        const rate = 1 / Math.max(dt, 1 / 240);
        vx = 0.5 * (vx + (px - x) * rate);
        vy = 0.5 * (vy + (py - y) * rate);
      } else vx = vy = 0;
      x = px;
      y = py;
      if (lettering.update(dt, x, y, vx, vy, reduced)) paint();
    },
  };
}
