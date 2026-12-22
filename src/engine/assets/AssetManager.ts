import { Signal } from '@core/Signal';

export interface AssetTask<T = unknown> {
  id: string;
  weight?: number;
  load: (signal?: AbortSignal) => Promise<T>;
}

/**
 * Modern Promise + AbortSignal staged asset preloader and cache.
 * Backend-agnostic: handles ImageBitmaps, JSON, ArrayBuffers, or custom backend loaders (e.g., GLTF/GLB, KTX2).
 */
export class AssetManager {
  readonly onProgress = new Signal<[progress: number]>();

  private readonly pending: AssetTask[] = [];
  private readonly cache = new Map<string, unknown>();
  private readonly inFlight = new Set<AbortController>();
  private progressValue = 0;

  get progress(): number {
    return this.progressValue;
  }

  queue<T>(task: AssetTask<T>): this {
    if (!this.cache.has(task.id)) {
      this.pending.push(task);
    }
    return this;
  }

  queueJson<T = unknown>(id: string, url: string, weight = 1): this {
    return this.queue<T>({
      id,
      weight,
      load: async (signal) => {
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`[AssetManager] Failed to load JSON: ${url} (${res.status})`);
        return (await res.json()) as T;
      },
    });
  }

  queueBinary(id: string, url: string, weight = 1): this {
    return this.queue<ArrayBuffer>({
      id,
      weight,
      load: async (signal) => {
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`[AssetManager] Failed to load binary: ${url} (${res.status})`);
        return res.arrayBuffer();
      },
    });
  }

  queueImageBitmap(
    id: string,
    url: string,
    options: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' },
    weight = 1
  ): this {
    return this.queue<ImageBitmap>({
      id,
      weight,
      load: async (signal) => {
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`[AssetManager] Failed to load image: ${url} (${res.status})`);
        const blob = await res.blob();
        return createImageBitmap(blob, options);
      },
    });
  }

  get<T>(id: string): T {
    if (!this.cache.has(id)) {
      throw new Error(`[AssetManager] Asset "${id}" not found in cache.`);
    }
    return this.cache.get(id) as T;
  }

  has(id: string): boolean {
    return this.cache.has(id);
  }

  /**
   * Loads everything queued so far. Rejects with the abort reason when `abortSignal` fires
   * or the manager is disposed, so callers never mistake a partial load for a complete one.
   */
  async loadAll(abortSignal?: AbortSignal, concurrency = 6): Promise<void> {
    abortSignal?.throwIfAborted();
    if (this.pending.length === 0) {
      this.progressValue = 1;
      this.onProgress.dispatch(1);
      return;
    }

    const batch = this.pending.splice(0, this.pending.length);
    const totalWeight = batch.reduce((sum, item) => sum + (item.weight ?? 1), 0);
    let loadedWeight = 0;
    let cursor = 0;

    const controller = new AbortController();
    const { signal } = controller;
    const forwardAbort = (): void => controller.abort(abortSignal?.reason);
    abortSignal?.addEventListener('abort', forwardAbort, { once: true });
    this.inFlight.add(controller);

    const worker = async (): Promise<void> => {
      while (cursor < batch.length) {
        signal.throwIfAborted();
        const item = batch[cursor++]!;
        const result = await item.load(signal);
        if (signal.aborted) {
          // The loader ignored the signal: nobody will read this result.
          releaseAsset(result);
          signal.throwIfAborted();
        }
        this.cache.set(item.id, result);
        loadedWeight += item.weight ?? 1;
        this.progressValue = totalWeight > 0 ? loadedWeight / totalWeight : 1;
        this.onProgress.dispatch(this.progressValue);
      }
    };

    const workerCount = Math.min(Math.max(1, concurrency), batch.length);
    const workers = Array.from({ length: workerCount }, () => worker());
    try {
      await Promise.all(workers);
    } finally {
      // After a failure the other workers may still be running and must stay cancellable.
      void Promise.allSettled(workers).then(() => {
        this.inFlight.delete(controller);
        abortSignal?.removeEventListener('abort', forwardAbort);
      });
    }
  }

  /** Cancels running loads and releases every cached asset (`ImageBitmap`s and values with a `dispose()` method). */
  dispose(): void {
    for (const controller of this.inFlight) controller.abort();
    this.inFlight.clear();
    for (const value of this.cache.values()) releaseAsset(value);
    this.cache.clear();
    this.pending.length = 0;
    this.onProgress.clear();
  }
}

function releaseAsset(value: unknown): void {
  if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) {
    value.close();
  } else if (typeof (value as { dispose?: unknown } | null)?.dispose === 'function') {
    (value as { dispose(): void }).dispose();
  }
}
