import './styles/main.css';
import { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import { QUALITY } from '@bottle/quality';
import { Engine } from '@core/Engine';
import { BottleScene } from '@scenes/BottleScene';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('app-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('[main] Missing #app-canvas element.');
  const preloader = document.getElementById('preloader');
  const percent = preloader?.querySelector('.meter span');

  const backend = new ThreeWebGPUBackend();
  const engine = new Engine({
    canvas,
    backend,
    // The liquid lives in compute shaders and atomics: there is nothing to fall back to.
    settings: { requireWebGPU: true, toneMapMode: 'neutral', aaMode: QUALITY.aaMode },
  });
  const scene = new BottleScene(engine, backend);

  // The engine gives downloads 85% of the progress. Here most of the wait is GPU
  // warmup, especially the last few tasks that compile the ray and screen shaders.
  const assets = 0.85;
  engine.onLoadProgress.add((progress) => {
    if (preloader?.dataset.state !== 'loading') return;
    const fraction =
      progress < assets
        ? (0.35 * progress) / assets
        : 1 - 0.65 * Math.sqrt((1 - progress) / (1 - assets));
    const value = Math.round(fraction * 100);
    if (preloader.getAttribute('aria-valuenow') === String(value)) return;
    preloader.style.setProperty('--progress', fraction.toFixed(3));
    preloader.setAttribute('aria-valuenow', String(value));
    if (percent) percent.textContent = `${value}%`;
  });
  engine.onReady.add(() => {
    preloader?.setAttribute('data-state', 'ready');
    // Screenshots do not wait for it to fade.
    if (engine.settings.hideUi) preloader?.remove();
  });

  // For scripts that step the scene by hand, never in production.
  if (import.meta.env.DEV) Object.assign(window, { engine, bottle: scene });
  await engine.boot(scene);

  import.meta.hot?.dispose(() => engine.dispose());
}

void bootstrap();
