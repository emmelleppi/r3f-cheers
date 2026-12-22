export type FallbackReason = 'webgpu-required' | 'gpu-init-failed' | 'device-lost';

export interface FallbackContent {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const DEFAULT_COPY: Record<FallbackReason, Omit<FallbackContent, 'onAction'>> = {
  'webgpu-required': {
    title: 'WebGPU is not available',
    message:
      'This 3D experience requires WebGPU. Please open it in a recent version of Chrome, Edge, or Safari with hardware acceleration enabled.',
  },
  'gpu-init-failed': {
    title: 'Unable to initialize 3D graphics',
    message:
      'Your browser or GPU could not create a WebGPU or WebGL 2 context. Try enabling hardware acceleration or reloading the page.',
    actionLabel: 'Reload page',
  },
  'device-lost': {
    title: 'Graphics context was interrupted',
    message: 'The GPU device was reset or temporarily lost. Reload to restore the 3D scene cleanly.',
    actionLabel: 'Reload scene',
  },
};

/**
 * Lightweight, accessible fallback overlay created lazily only when GPU init fails,
 * WebGPU is required but unavailable, or the GPU device is lost.
 */
export class FallbackOverlay {
  private root: HTMLDivElement | null = null;

  show(reason: FallbackReason, custom?: Partial<FallbackContent>): void {
    if (typeof document === 'undefined') return;
    this.hide();

    const defaults = DEFAULT_COPY[reason];
    const title = custom?.title ?? defaults.title;
    const message = custom?.message ?? defaults.message;
    const actionLabel = custom?.actionLabel ?? defaults.actionLabel;
    const onAction = custom?.onAction ?? (() => window.location.reload());

    const overlay = document.createElement('div');
    overlay.className = 'engine-fallback';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'engine-fallback-title');
    overlay.setAttribute('aria-describedby', 'engine-fallback-desc');

    const card = document.createElement('div');
    card.className = 'engine-fallback__card';

    const h2 = document.createElement('h2');
    h2.id = 'engine-fallback-title';
    h2.className = 'engine-fallback__title';
    h2.textContent = title;

    const p = document.createElement('p');
    p.id = 'engine-fallback-desc';
    p.className = 'engine-fallback__message';
    p.textContent = message;

    card.append(h2, p);

    let btn: HTMLButtonElement | null = null;
    if (actionLabel) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'engine-fallback__button';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => onAction());
      card.appendChild(btn);
    }

    overlay.appendChild(card);
    document.body.appendChild(overlay);
    this.root = overlay;

    // Hide preloader if still visible so the error dialog is unobstructed
    document.getElementById('preloader')?.setAttribute('data-state', 'ready');

    // Without an action the dialog itself takes focus, so screen readers announce it.
    if (!btn) overlay.tabIndex = -1;
    (btn ?? overlay).focus();
  }

  hide(): void {
    this.root?.remove();
    this.root = null;
  }

  dispose(): void {
    this.hide();
  }
}
