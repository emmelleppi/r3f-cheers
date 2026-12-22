import { type AssetManifestMesh, resolveManifestLayer } from '@assets/AssetManifest';
import { attribute, float, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from './commonNodes';

interface LayerNodes {
  1: FloatNode;
  2: Vec2Node;
  3: Vec3Node;
  4: Vec4Node;
}

const NODE_TYPE = { SCALAR: 'float', VEC2: 'vec2', VEC3: 'vec3', VEC4: 'vec4' } as const;

/**
 * Reads a Forge vertex layer with its manifest range applied (`min + raw * (max - min)`),
 * from a standalone or packed attribute. Build it once in `init()`: ranges are baked into the graph as constants,
 * so meshes with different ranges need their own material.
 *
 * `size` is the expected number of components, checked so a missing layer fails at setup instead of rendering wrong.
 */
export function manifestLayerNode<N extends 1 | 2 | 3 | 4>(
  mesh: AssetManifestMesh,
  name: string,
  size: N
): LayerNodes[N] {
  const channels = resolveManifestLayer(mesh, name);
  if (channels?.length !== size) {
    throw new Error(
      `[manifestLayerNode] "${mesh.node}" has no ${size}-component vertex layer "${name}" ` +
        `(found ${channels?.length ?? 0}). Available: ${mesh.layers.map((l) => l.name).join(', ')}`
    );
  }
  const values = channels.map(({ threeName, type, component, offset, scale }) => {
    const source = attribute(threeName, NODE_TYPE[type]);
    const raw = type === 'SCALAR' ? source : (source as unknown as Vec4Node)['xyzw'[component] as 'x'];
    return (raw as FloatNode).mul(scale).add(offset);
  });
  const [x, y, z, w] = values as [FloatNode, FloatNode, FloatNode, FloatNode];
  const node =
    size === 1 ? float(x) : size === 2 ? vec2(x, y) : size === 3 ? vec3(x, y, z) : vec4(x, y, z, w);
  return node as unknown as LayerNodes[N];
}
