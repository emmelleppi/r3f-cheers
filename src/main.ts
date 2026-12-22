import { App } from './app';
import { createGui } from './core/gui';
import { createRenderer } from './core/renderer';
import { createControls } from './ui/controls';

function showMessage(text: string): void {
  document.querySelector('#loader')?.remove();
  const element = document.querySelector<HTMLElement>('#message')!;
  element.textContent = text;
  element.hidden = false;
}

async function main(): Promise<void> {
  const renderer = await createRenderer(document.querySelector<HTMLElement>('#app')!);
  if (!renderer) {
    showMessage('This demo needs WebGPU. Try a recent version of Chrome, Edge, Safari or Firefox.');
    return;
  }

  const app = await App.create(renderer);
  const resize = () => app.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();
  createGui();
  createControls(app);
  if (import.meta.env.DEV) Object.assign(window, { app });
  await renderer.setAnimationLoop((time) => app.frame(time));
  await app.ready;
  const loader = document.querySelector<HTMLElement>('#loader')!;
  loader.classList.add('done');
  loader.addEventListener('transitionend', () => loader.remove());
}

main().catch((error: unknown) => {
  console.error(error);
  showMessage('Something went wrong while starting the demo.');
});
