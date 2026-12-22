import type * as THREE from 'three/webgpu';

/** Collects GPU resources as they are created, so that nothing is forgotten when the scene goes. */
export class Disposer {
  private readonly items: Array<{ dispose(): void }> = [];

  add<T extends { dispose(): void }>(item: T): T {
    this.items.push(item);
    return item;
  }

  /** Storage nodes do not own their buffer: the attribute behind them does. */
  buffer<T extends { value: unknown }>(node: T): T {
    this.items.push(node.value as THREE.BufferAttribute & { dispose(): void });
    return node;
  }

  dispose(): void {
    for (const item of this.items) item.dispose();
    this.items.length = 0;
  }
}
