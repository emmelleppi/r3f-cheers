import './styles/main.css';
import { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import { QUALITY } from '@bottle/quality';
import { Engine } from '@core/Engine';
import { BottleScene } from '@scenes/BottleScene';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('app-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('[main] Missing #app-canvas element.');
  const preloader = document.getElementById('preloader');

  const backend = new ThreeWebGPUBackend();
  const engine = new Engine({
    canvas,
    backend,
    // The liquid lives in compute shaders and atomics: there is nothing to fall back to.
    settings: { requireWebGPU: true, toneMapMode: 'neutral', aaMode: QUALITY.aaMode },
  });
  const scene = new BottleScene(engine, backend);

  engine.onLoadProgress.add((progress) => {
    preloader?.style.setProperty('--progress', progress.toFixed(3));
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
