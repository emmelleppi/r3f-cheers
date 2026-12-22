/**
 * Forge `extras.assetManifest` v1: schema and range decoding. GPU-agnostic, so every backend can share it.
 */

export interface AssetManifestVertexAttr {
  semantic: string;
  threeName: string;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4';
  component: number;
  componentType: 'FLOAT' | 'UNSIGNED_BYTE' | 'UNSIGNED_SHORT';
  encoded: boolean;
}

export interface AssetManifestTexture {
  file: string;
  channel: 'R' | 'G' | 'B' | 'A';
  width: number;
  height: number;
  alignment: 'corner' | 'center';
  firstRow: 'v0' | 'v1';
}

export interface AssetManifestLayer {
  name: string;
  kind: 'analysis' | 'mask' | 'bake' | 'geometry' | 'other';
  components: 1 | 2 | 3 | 4;
  componentNames?: string[];
  range: { min: number[]; max: number[] };
  meaning?: string;
  vertexAttribute: AssetManifestVertexAttr | null;
  texture: AssetManifestTexture | null;
}

export interface AssetManifestMesh {
  node: string;
  vertices?: number;
  triangles?: number;
  uv?: string;
  layers: AssetManifestLayer[];
}

/**
 * Shared v1 manifest schema embedded by Forge inside GLB `extras.assetManifest`.
 */
export interface AssetManifest {
  kind: 'asset-manifest';
  version: 1;
  generator: string;
  units?: string;
  up?: '+Y';
  bounds?: { min: number[]; max: number[] };
  sun?: { direction: [number, number, number] };
  meshes: AssetManifestMesh[];
  source?: Record<string, unknown>;
}

/** One scalar of a layer: `value = offset + scale * attribute[component]` (normalized integers already in 0..1). */
export interface LayerChannel {
  threeName: string;
  type: AssetManifestVertexAttr['type'];
  component: number;
  offset: number;
  scale: number;
}

/** Structural subset of `THREE.BufferAttribute` whose `getComponent` denormalizes integer storage. */
export interface VertexAttributeLike {
  readonly count: number;
  getComponent(index: number, component: number): number;
}

export function isAssetManifest(value: unknown): value is AssetManifest {
  const m = value as Partial<AssetManifest> | null | undefined;
  return m?.kind === 'asset-manifest' && m.version === 1 && Array.isArray(m.meshes);
}

/**
 * Resolves a layer to its channels, whether it was exported as its own attribute (`daoP`)
 * or split into packed scalars (`daoP.x`, `daoP.y`, `daoP.z`). Returns null when it is not a vertex layer.
 */
export function resolveManifestLayer(mesh: AssetManifestMesh, name: string): LayerChannel[] | null {
  const whole = mesh.layers.find((l) => l.name === name && l.vertexAttribute);
  if (whole) return layerChannels(whole);

  const channels: LayerChannel[] = [];
  for (const axis of 'xyzw') {
    const part = mesh.layers.find((l) => l.name === `${name}.${axis}` && l.vertexAttribute);
    if (!part) break;
    channels.push(...layerChannels(part));
  }
  return channels.length > 0 ? channels : null;
}

function layerChannels({ components, range, vertexAttribute }: AssetManifestLayer): LayerChannel[] {
  const { threeName, type, component, encoded } = vertexAttribute!;
  return Array.from({ length: components }, (_, c) => {
    const min = range.min[c] ?? 0;
    const max = range.max[c] ?? 1;
    return {
      threeName,
      type,
      component: component + c,
      offset: encoded ? min : 0,
      scale: encoded ? max - min : 1,
    };
  });
}

/** Decodes a layer on the CPU into tightly packed values, or null when the layer or its attribute is missing. */
export function decodeManifestLayer(
  mesh: AssetManifestMesh,
  name: string,
  getAttribute: (threeName: string) => VertexAttributeLike | undefined
): Float32Array | null {
  const channels = resolveManifestLayer(mesh, name);
  if (!channels) return null;
  const sources = channels.map((channel) => getAttribute(channel.threeName));
  const count = sources[0]?.count ?? 0;
  if (sources.some((source) => source?.count !== count)) return null;

  const size = channels.length;
  const out = new Float32Array(count * size);
  channels.forEach(({ component, offset, scale }, c) => {
    const source = sources[c]!;
    for (let i = 0; i < count; i++) {
      out[i * size + c] = offset + scale * source.getComponent(i, component);
    }
  });
  return out;
}
