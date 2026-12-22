import { Signal } from '@core/Signal';
import type { SceneController } from '@core/Types';

export type SceneFactory = () => SceneController;

export interface SceneSwitchOptions {
  /** Optional async transition-out hook (e.g., fade curtain in) run before disposing the current scene */
  onBeforeSwap?: (fromId: string | null, toId: string) => Promise<void> | void;
  /** Optional async transition-in hook (e.g., fade curtain out) run after the new scene is ready */
  onAfterSwap?: (fromId: string | null, toId: string) => Promise<void> | void;
}

export interface SceneSwitchHooks {
  loadAssets: () => Promise<void>;
  resizeScene: (scene: SceneController) => void;
  compileScene: () => Promise<void>;
  resetTemporalHistory: () => void;
  syncScroll: () => void;
  setSuspended: (suspended: boolean) => void;
}

/**
 * Multi-scene registry & non-overlapping transition coordinator.
 * Supports named factories (`register('home', () => new HomeScene(...))`) or direct SceneController instances,
 * guaranteeing clean `dispose()`, asset preloading, async shader warmup, and temporal history resets.
 */
export class SceneManager {
  readonly onChange = new Signal<[nextId: string, prevId: string | null]>();

  private readonly registry = new Map<string, SceneFactory>();
  private currentScene: SceneController | null = null;
  private currentId: string | null = null;
  private switching = false;
  private queued: {
    target: string | SceneController;
    id: string;
    options?: SceneSwitchOptions;
  } | null = null;

  get current(): SceneController | null {
    return this.currentScene;
  }

  get activeId(): string | null {
    return this.currentId;
  }

  get isSwitching(): boolean {
    return this.switching;
  }

  register(id: string, factory: SceneFactory): this {
    this.registry.set(id, factory);
    return this;
  }

  has(id: string): boolean {
    return this.registry.has(id);
  }

  /**
   * Used by initial `Engine.boot()` to set the first active scene directly.
   */
  setInitial(scene: SceneController, id = 'default'): void {
    this.currentScene = scene;
    this.currentId = id;
  }

  /**
   * Switches cleanly to a registered scene ID or direct SceneController instance.
   * If called while a switch is already in flight, queues only the latest request.
   */
  async switchTo(
    target: string | SceneController,
    hooks: SceneSwitchHooks,
    options?: SceneSwitchOptions
  ): Promise<void> {
    const nextId = typeof target === 'string' ? target : target.constructor.name || 'scene';

    if (this.switching) {
      this.queued = { target, id: nextId, options };
      return;
    }

    if (typeof target === 'string' && target === this.currentId && this.currentScene) {
      return;
    }

    this.switching = true;
    const prevId = this.currentId;
    const prevScene = this.currentScene;

    try {
      const nextScene = this.resolveScene(target);

      // 1. Preload next scene assets while old scene stays alive (or behind curtain)
      await options?.onBeforeSwap?.(prevId, nextId);
      nextScene.preInit?.();
      await hooks.loadAssets();

      // 2. Suspend rendering during GPU swap & dispose previous scene
      hooks.setSuspended(true);
      prevScene?.dispose();
      this.currentScene = null;

      // 3. Init, resize, async compile warmup, and reset TAA / temporal buffers
      await nextScene.init();
      hooks.resizeScene(nextScene);
      await hooks.compileScene();
      hooks.resetTemporalHistory();
      hooks.syncScroll();

      this.currentScene = nextScene;
      this.currentId = nextId;
      nextScene.start?.();
      hooks.setSuspended(false);

      this.onChange.dispatch(nextId, prevId);
      await options?.onAfterSwap?.(prevId, nextId);
    } finally {
      hooks.setSuspended(false);
      this.switching = false;
    }

    // Drain latest queued request if user triggered another route mid-transition
    if (this.queued) {
      const pending = this.queued;
      this.queued = null;
      await this.switchTo(pending.target, hooks, pending.options);
    }
  }

  private resolveScene(target: string | SceneController): SceneController {
    if (typeof target !== 'string') return target;
    const factory = this.registry.get(target);
    if (!factory) {
      throw new Error(`[SceneManager] Scene "${target}" is not registered.`);
    }
    return factory();
  }

  dispose(): void {
    this.queued = null;
    this.currentScene?.dispose();
    this.currentScene = null;
    this.currentId = null;
    this.registry.clear();
    this.onChange.clear();
  }
}
