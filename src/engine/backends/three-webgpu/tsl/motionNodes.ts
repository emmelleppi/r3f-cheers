import { Fn, positionPrevious } from 'three/tsl';
import type { Vec3Node } from './commonNodes';

/**
 * `positionNode` for vertices moved in the shader (waves, GPU particles, vertex animation).
 *
 * Three.js derives motion vectors from `positionPrevious`, which stays the undeformed geometry unless the
 * material writes it: TRAA would then reproject its history from the wrong place and flicker at rest.
 * `previous` is the same local position one frame earlier, e.g. evaluated with `backend.uPreviousTime`.
 * It is compiled only when the pass renders velocity.
 */
export function animatedPositionNode(current: Vec3Node, previous: Vec3Node): Vec3Node {
  return Fn((builder) => {
    // Missing from the published types.
    const { needsPreviousData } = builder as unknown as { needsPreviousData(): boolean };
    if (needsPreviousData.call(builder)) positionPrevious.assign(previous);
    return current;
  })() as unknown as Vec3Node;
}
