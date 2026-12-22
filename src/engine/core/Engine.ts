import { AssetManager } from '@assets/AssetManager';
import { AudioManager } from '@audio/AudioManager';
import type { RenderBackend } from '@backends/RenderBackend';
import { computeViewportMetrics, type DeviceCapabilities, probeCapabilities } from '@core/Capabilities';
import { type FallbackContent, FallbackOverlay, type FallbackReason } from '@core/FallbackOverlay';
import { type SceneFactory, SceneManager, type SceneSwitchOptions } from '@core/SceneManager';
import { createSettings, type EngineSettings } from '@core/Settings';
import { Signal } from '@core/Signal';
import { TaskQueue } from '@core/TaskQueue';
import type { FrameContext, SceneController, ViewportMetrics } from '@core/Types';
import type { DebugGui } from '@debug/DebugGui';
import type { Profiler } from '@debug/Profiler';
import { StatsOverlay } from '@debug/StatsOverlay';
import { DomRectSync } from '@input/DomRectSync';
import { InputManager } from '@input/InputManager';
import { ScrollManager } from '@input/ScrollManager';
import { MotionScheduler } from '@motion/Motion';
import { TweenManager } from '@motion/Tween';

const MAX_DT = 1 / 20;

export interface EngineError {
  reason: FallbackReason;
  message: string;
  cause?: unknown;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  backend: RenderBackend;
  settings?: Partial<EngineSettings>;
  /** Set false when hosting the engine inside an external RAF loop (SDK/widget mode) */
  autoAttachDom?: boolean;
  /** Set false to keep audio off until `engine.audio.unlock()` is called, e.g. from a sound button (default true) */
  autoUnlockAudio?: boolean;
  /** Set false when an external host app renders its own error/fallback UI via `engine.onError` */
  showFallbackOverlay?: boolean;
  /** Replaces parts of the default fallback texts, e.g. to translate them */
  fallbackContent?: Partial<Record<FallbackReason, Partial<FallbackContent>>>;
}

/**
 * Backend-agnostic core engine orchestrating:
 * - Staged boot (preRun -> run -> preload -> frame-sliced warmup -> start)
 * - Multi-scene registry & clean transitions (`engine.scenes` / `engine.switchScene`)
 * - Graceful GPU fallback & `onDeviceLost` recovery overlay
 * - Deterministic RAF loop (or host-driven `step(dt)` in embeddable SDK mode)
 * - Debounced resize + static DPR & pixel-budget enforcement (never dynamic/adaptive resolution)
 * - Zero-render sleep mode when hidden or paused
 * - Progressive lazy -> eager DOM image promotion
 */
export class Engine {
  readonly settings: EngineSettings;
  readonly assets = new AssetManager();
  readonly audio = new AudioManager();
  readonly input = new InputManager();
  readonly scroll = new ScrollManager();
  readonly domRects = new DomRectSync();
  readonly motion = new MotionScheduler();
  readonly tweens = new TweenManager();
  readonly warmup = new TaskQueue();
  readonly scenes = new SceneManager();

  readonly onLoadProgress = new Signal<[progress: number]>();
  readonly onReady = new Signal();
  readonly onResize = new Signal<[viewport: ViewportMetrics]>();
  readonly onError = new Signal<[error: EngineError]>();

  readonly canvas: HTMLCanvasElement;
  readonly backend: RenderBackend;

  capabilities!: DeviceCapabilities;
  debugGui: DebugGui | null = null;
  profiler: Profiler | null = null;

  readonly viewport: ViewportMetrics = {
    cssWidth: 1,
    cssHeight: 1,
    dpr: 1,
    dprWidth: 1,
    dprHeight: 1,
    renderWidth: 1,
    renderHeight: 1,
    aspect: 1,
    isMobileLayout: false,
  };

  isPaused = false;
  isRenderSuspended = false;

  private readonly autoAttachDom: boolean;
  private readonly autoUnlockAudio: boolean;
  private readonly showFallbackOverlay: boolean;
  private readonly fallbackContent: EngineOptions['fallbackContent'];
  private readonly fallbackOverlay = new FallbackOverlay();
  private readonly statsOverlay = new StatsOverlay();

  private rafId: number | null = null;
  private lastTimeMs = 0;
  private elapsed = 0;
  private tick = 0;
  private needsResize = true;
  private pendingCssWidth = 0;
  private pendingCssHeight = 0;
  private lazyImages: HTMLImageElement[] = [];
  private deviceLost = false;
  private disposed = false;

  private readonly frameCtx: FrameContext = {
    dt: 0,
    elapsed: 0,
    tick: 0,
    viewport: this.viewport,
  };

  constructor(options: EngineOptions) {
    this.canvas = options.canvas;
    this.backend = options.backend;
    this.settings = createSettings(options.settings);
    this.autoAttachDom = options.autoAttachDom ?? true;
    this.autoUnlockAudio = options.autoUnlockAudio ?? true;
    this.showFallbackOverlay = options.showFallbackOverlay ?? true;
    this.fallbackContent = options.fallbackContent;
  }

  registerScene(id: string, factory: SceneFactory): this {
    this.scenes.register(id, factory);
    return this;
  }

  setScene(scene: SceneController, id = 'default'): void {
    this.scenes.setInitial(scene, id);
  }

  /**
   * Switches cleanly to a registered scene ID or direct SceneController instance:
   * preloads assets, disposes previous scene, warms up pipelines, and resets temporal history.
   */
  async switchScene(target: string | SceneController, options?: SceneSwitchOptions): Promise<void> {
    if (this.disposed || this.deviceLost) return;
    try {
      await this.scenes.switchTo(
        target,
        {
          loadAssets: () => this.assets.loadAll(),
          resizeScene: (scene) => {
            this.applyResizeIfNeeded();
            scene.resize?.(this.viewport);
          },
          compileScene: async () => {
            if (this.backend.compile) {
              await this.backend.compile();
            }
          },
          resetTemporalHistory: () => {
            this.backend.resetTemporalHistory?.();
          },
          syncScroll: () => {
            this.scroll.measure();
            this.scroll.syncImmediate();
          },
          setSuspended: (suspended) => {
            this.isRenderSuspended = suspended || document.hidden || this.deviceLost;
          },
        },
        options
      );
    } catch (err) {
      // `dispose()` cancels the load on purpose.
      if (!this.disposed) throw err;
    }
  }

  /**
   * Full staged bootstrap for standalone apps.
   * Returns `false` cleanly (showing fallback UI) if GPU init fails or WebGPU is required but unavailable,
   * and silently when `dispose()` is called while booting.
   */
  async boot(initialScene: SceneController | string, sceneId = 'default'): Promise<boolean> {
    // 1. preRun: probe capabilities & wait for CSS vars on Safari
    this.capabilities = await probeCapabilities();
    await this.waitForCssVars();
    if (this.disposed) return false;

    if (this.settings.requireWebGPU && (!this.capabilities.hasWebGPU || this.settings.forceWebGL)) {
      this.reportFailure('webgpu-required', 'WebGPU is required by this application but unavailable.');
      return false;
    }

    // 2. run: init GPU backend (async for WebGPU) + input/scroll + optional lazy debug tools
    try {
      await this.backend.init({
        canvas: this.canvas,
        forceWebGL: this.settings.forceWebGL || !this.capabilities.hasWebGPU,
        antialias: this.settings.useMSAA,
        aaMode: this.settings.aaMode,
        bloomMode: this.settings.bloomMode,
        toneMapMode: this.settings.toneMapMode,
        lensFlare: this.settings.lensFlare,
        bokeh: this.settings.bokeh,
        gtao: this.settings.gtao,
        debugView: this.settings.debugView,
        alpha: false,
        trackTimestamp: this.settings.stats || this.settings.profile,
        onDeviceLost: (info) => {
          this.handleDeviceLost(info.api, info.message);
        },
      });
    } catch (err) {
      if (this.disposed) return false;
      this.reportFailure(
        'gpu-init-failed',
        err instanceof Error ? err.message : 'Failed to initialize GPU backend.',
        err
      );
      return false;
    }

    if (this.disposed) {
      // `dispose()` ran before the backend had anything to release.
      this.backend.dispose();
      return false;
    }

    if (this.settings.requireWebGPU && !this.backend.isWebGPU) {
      this.reportFailure('webgpu-required', 'Renderer fell back to WebGL 2, but WebGPU is required.');
      return false;
    }

    if (this.autoAttachDom) {
      this.audio.attach(this.autoUnlockAudio);
      this.input.attach(window);
      this.scroll.attach();
      window.addEventListener('resize', this.handleWindowResize, { passive: true });
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      this.setSize(window.innerWidth, window.innerHeight);
    }

    if (this.settings.stats) {
      this.statsOverlay.mount();
    }

    // Its own chunk: visitors who do not ask for it never download it.
    if (this.settings.profile) {
      const { Profiler: ProfilerCtor } = await import('@debug/Profiler');
      if (this.disposed) return false;
      this.profiler = new ProfilerCtor(this);
      this.onReady.once(() => this.profiler?.mount());
    }

    // The DEV guard also removes Tweakpane and the look-dev panels from production builds.
    if (import.meta.env.DEV && this.settings.debug) {
      const { DebugGui: DebugGuiCtor } = await import('@debug/DebugGui');
      this.debugGui = new DebugGuiCtor();
      await this.debugGui.init('Debug');
      await this.backend.mountDebugGui?.(this.debugGui, this);
      if (this.disposed) return false;
    }

    // Resolve initial scene (either registered ID or direct SceneController)
    const scene =
      typeof initialScene === 'string'
        ? (() => {
            if (!this.scenes.has(initialScene)) {
              throw new Error(`[Engine] Initial scene "${initialScene}" is not registered.`);
            }
            // Instantiate via SceneManager switch flow or direct factory
            return initialScene;
          })()
        : initialScene;

    if (typeof scene === 'string') {
      await this.switchScene(scene);
      if (this.disposed) return false;
      this.onLoadProgress.dispatch(1);
      this.onReady.dispatch();
      if (this.autoAttachDom) {
        this.scheduleLazyImagePromotion();
        this.startLoop();
      }
      return true;
    }

    this.scenes.setInitial(scene, sceneId);

    // 3. preInit scene (queues assets) + weighted preload
    scene.preInit?.();

    const preloadStart = performance.now();
    this.assets.onProgress.add((p) => {
      this.onLoadProgress.dispatch(p * 0.85);
    });
    try {
      await this.assets.loadAll();
    } catch (err) {
      if (this.disposed) return false;
      throw err;
    }
    if (this.disposed) return false;
    const { timings } = this.warmup;
    timings.set('boot', preloadStart);
    timings.set('assets', performance.now() - preloadStart);

    // 4. init scene (creates GPU meshes/pipelines) + frame-sliced shader warmup
    this.applyResizeIfNeeded();
    const initStart = performance.now();
    await scene.init();
    timings.set('init', performance.now() - initStart);
    if (this.disposed) return false;
    scene.resize?.(this.viewport);

    if (this.backend.compile) {
      this.warmup.add({
        label: 'backend-compile',
        run: () => this.backend.compile!(),
      });
    }

    await this.drainWarmupByFrame();

    // Respect optional minimum preloader aesthetics
    if (!this.settings.skipIntro && this.settings.minPreloadSec > 0) {
      const elapsedSec = (performance.now() - preloadStart) / 1000;
      const remainMs = Math.max(0, (this.settings.minPreloadSec - elapsedSec) * 1000);
      if (remainMs > 0) {
        await new Promise((r) => window.setTimeout(r, remainMs));
      }
    }

    if (this.disposed) return false;
    this.onLoadProgress.dispatch(1);

    // 5. start
    if (this.settings.startSection) {
      this.scroll.scrollToSection(this.settings.startSection, { behavior: 'instant' });
    }
    this.scroll.syncImmediate();
    scene.start?.();
    this.onReady.dispatch();

    if (this.autoAttachDom) {
      this.scheduleLazyImagePromotion();
      this.startLoop();
    }

    return true;
  }

  setSize(cssWidth: number, cssHeight: number): void {
    this.pendingCssWidth = Math.max(1, cssWidth);
    this.pendingCssHeight = Math.max(1, cssHeight);
    this.needsResize = true;
  }

  startLoop(): void {
    if (this.rafId !== null || this.disposed || this.deviceLost) return;
    this.lastTimeMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /**
   * Single deterministic frame step.
   * Can be invoked by the internal RAF loop OR by an external host (SDK/widget mode).
   */
  step(rawDt: number): void {
    if (this.disposed || this.deviceLost) return;

    const isFixedClock = this.settings.fixTime !== null;
    const dt = this.isPaused || isFixedClock ? 0 : Math.min(Math.max(rawDt, 0), MAX_DT);
    const measured = this.settings.stats || this.settings.profile;
    const frameStart = measured ? performance.now() : 0;

    // 1. Debounced resize once per frame
    this.applyResizeIfNeeded();

    // 2. Promote 1 lazy DOM image per frame if queued
    if (this.lazyImages.length > 0) {
      const img = this.lazyImages.shift();
      if (img) img.loading = 'eager';
    }

    if (this.isRenderSuspended) {
      return;
    }

    const activeScene = this.scenes.current;

    this.elapsed = isFixedClock ? this.settings.fixTime! : this.elapsed + dt;
    this.frameCtx.dt = dt;
    this.frameCtx.elapsed = this.elapsed;
    this.frameCtx.tick = isFixedClock ? 0 : this.tick;

    // 3. Motion, input, scroll & DOM-to-3D rects
    this.motion.update(dt);
    this.tweens.update(dt);
    this.input.update(dt);
    this.scroll.update(dt);
    this.domRects.update(this.scroll.currentY, this.viewport);

    // 4. Backend & scene preUpdate (PostProfile reset/blend)
    this.backend.preUpdate(dt, this.elapsed);
    activeScene?.preUpdate?.(this.frameCtx);

    // 5. Scene update (camera rig, compute shaders, animations)
    activeScene?.update(this.frameCtx);

    // 6. Render & post-processing
    this.backend.render(dt);

    // 7. Post-update & reset per-frame input deltas
    activeScene?.postUpdate?.(this.frameCtx);
    this.input.postUpdate();

    if (measured) {
      const cpuMs = performance.now() - frameStart;
      this.profiler?.record(Math.max(rawDt, 0) * 1000, cpuMs);
      this.statsOverlay.record(
        Math.max(rawDt, 0),
        cpuMs,
        this.backend,
        this.viewport.renderWidth,
        this.viewport.renderHeight
      );
    }

    this.tick++;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();

    if (this.autoAttachDom) {
      window.removeEventListener('resize', this.handleWindowResize);
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.scenes.dispose();
    // Before the backend: loaded assets may own GPU resources.
    this.assets.dispose();
    this.backend.dispose();
    this.audio.dispose();
    this.input.dispose();
    this.scroll.dispose();
    this.domRects.dispose();
    this.motion.dispose();
    this.tweens.clear();
    this.warmup.clear();
    this.debugGui?.dispose();
    this.profiler?.dispose();
    this.statsOverlay.dispose();
    this.fallbackOverlay.dispose();
    this.onLoadProgress.clear();
    this.onReady.clear();
    this.onResize.clear();
    this.onError.clear();
  }

  private handleDeviceLost(api: string, message: string): void {
    if (this.disposed || this.deviceLost) return;
    this.deviceLost = true;
    this.isRenderSuspended = true;
    this.stopLoop();
    this.reportFailure('device-lost', `${api} device lost: ${message}`);
  }

  private reportFailure(reason: FallbackReason, message: string, cause?: unknown): void {
    const err: EngineError = { reason, message, cause };
    this.onError.dispatch(err);
    if (this.showFallbackOverlay) {
      this.fallbackOverlay.show(reason, this.fallbackContent?.[reason]);
    }
  }

  private readonly loop = (nowMs: number): void => {
    if (this.disposed || this.deviceLost) return;
    const rawDt = (nowMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = nowMs;
    this.step(rawDt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private readonly handleWindowResize = (): void => {
    this.setSize(window.innerWidth, window.innerHeight);
  };

  private readonly handleVisibilityChange = (): void => {
    this.isRenderSuspended = document.hidden || this.deviceLost || this.scenes.isSwitching;
    if (!document.hidden && !this.deviceLost) {
      this.lastTimeMs = performance.now();
    }
  };

  private applyResizeIfNeeded(): void {
    if (!this.needsResize || !this.capabilities) return;
    this.needsResize = false;

    const w = this.pendingCssWidth || window.innerWidth;
    const h = this.pendingCssHeight || window.innerHeight;
    computeViewportMetrics(w, h, this.settings, this.capabilities, this.viewport);

    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--vh', `${this.viewport.cssHeight * 0.01}px`);
    }

    this.input.resize(this.viewport.cssWidth, this.viewport.cssHeight);
    this.scroll.measure();
    this.domRects.measureAll();
    this.domRects.update(this.scroll.currentY, this.viewport);
    this.backend.resize(this.viewport);
    this.scenes.current?.resize?.(this.viewport);
    this.onResize.dispatch(this.viewport);
  }

  private drainWarmupByFrame(): Promise<void> {
    if (this.warmup.isDone) return Promise.resolve();
    return new Promise((resolve) => {
      const tickWarmup = (): void => {
        const done = this.warmup.step();
        this.onLoadProgress.dispatch(0.85 + this.warmup.progress * 0.15);
        if (done) {
          resolve();
        } else {
          requestAnimationFrame(tickWarmup);
        }
      };
      requestAnimationFrame(tickWarmup);
    });
  }

  /**
   * Safari CSS-var boot guard: waits up to 20 frames until stylesheets are parsed
   * and root custom properties are readable.
   */
  private waitForCssVars(): Promise<void> {
    if (typeof document === 'undefined') return Promise.resolve();
    let attempts = 0;
    return new Promise((resolve) => {
      const check = (): void => {
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim();
        if (bg.length > 0 || attempts >= 20) {
          resolve();
        } else {
          attempts++;
          requestAnimationFrame(check);
        }
      };
      check();
    });
  }

  private scheduleLazyImagePromotion(): void {
    window.setTimeout(() => {
      if (this.disposed) return;
      this.lazyImages = Array.from(document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]'));
    }, 1000);
  }
}
