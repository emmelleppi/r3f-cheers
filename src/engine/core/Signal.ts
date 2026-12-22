export type SignalListener<T extends unknown[]> = (...args: T) => void;

export interface SignalSubscribeOptions {
  /** Automatically unsubscribe when this AbortSignal fires */
  signal?: AbortSignal;
}

/**
 * Lightweight, zero-dependency typed event signal with native AbortSignal cleanup.
 */
export class Signal<T extends unknown[] = []> {
  private readonly listeners = new Set<SignalListener<T>>();

  add(fn: SignalListener<T>, options?: SignalSubscribeOptions): () => void {
    if (options?.signal?.aborted) {
      return () => {};
    }
    this.listeners.add(fn);
    const unsub = (): void => {
      this.listeners.delete(fn);
    };
    options?.signal?.addEventListener('abort', unsub, { once: true });
    return unsub;
  }

  once(fn: SignalListener<T>, options?: SignalSubscribeOptions): () => void {
    if (options?.signal?.aborted) {
      return () => {};
    }
    const wrapped: SignalListener<T> = (...args) => {
      this.listeners.delete(wrapped);
      fn(...args);
    };
    return this.add(wrapped, options);
  }

  remove(fn: SignalListener<T>): void {
    this.listeners.delete(fn);
  }

  dispatch(...args: T): void {
    for (const fn of this.listeners) {
      fn(...args);
    }
  }

  clear(): void {
    this.listeners.clear();
  }

  get size(): number {
    return this.listeners.size;
  }
}
