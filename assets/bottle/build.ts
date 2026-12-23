// Builds the bottle in Baku. Run with ./build.sh
import bpy from 'bpy';
import { type BottleName, innerProfile, outerProfile, profiles, wallRadius } from './profile.ts';

declare const D: any, C: any, ba: any, bulk: any, params: { out: string; name: BottleName };

type Vec3 = [number, number, number];
const SEGMENTS = 128;

/** Grid of `rings` closed loops to a mesh. Loops at radius 0 collapse to a single vertex. */
async function revolve(
  name: string,
  rings: { at: (angle: number) => Vec3; pole?: boolean }[],
  segments: number
) {
  const positions: number[] = [];
  const faces: number[] = [];
  const sizes: number[] = [];
  const start: number[] = [];
  for (const ring of rings) {
    start.push(positions.length / 3);
    const count = ring.pole ? 1 : segments;
    for (let i = 0; i < count; i++) positions.push(...ring.at((i / segments) * Math.PI * 2));
  }
  // Rings go up the outside, so this order faces outwards.
  const face = (...v: number[]) => {
    faces.push(...v);
    sizes.push(v.length);
  };
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      const a = start[r]!;
      const b = start[r + 1]!;
      if (rings[r]!.pole) face(a, b + j, b + i);
      else if (rings[r + 1]!.pole) face(a + i, a + j, b);
      else face(a + i, a + j, b + j, b + i);
    }
  }
  const mesh = D.meshes.new(name);
  const object = D.objects.new(name, mesh);
  C.scene.collection.objects.link(object);
  await bulk.mesh_upload({
    object: name,
    positions: new Float32Array(positions),
    face_vertices: new Int32Array(faces),
    face_sizes: new Int32Array(sizes),
  });
  return object;
}

// Three's +Z (towards the camera) is Blender's -Y.
const polar =
  (r: number, z: number) =>
  (a: number): Vec3 => [r * Math.sin(a), -r * Math.cos(a), z];
const ring = ([r, y]: readonly [number, number]) => ({ at: polar(r, y), pole: r < 1e-4 });

/** Drops points of a dense profile where it is straight. */
function simplify(points: (readonly [number, number])[], tolerance: number): (readonly [number, number])[] {
  const [a, b] = [points[0]!, points[points.length - 1]!];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let worst = 0;
  let index = 0;
  points.forEach((p, i) => {
    const d = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / length;
    if (d > worst) [worst, index] = [d, i];
  });
  if (worst <= tolerance) return [a, b];
  return [
    ...simplify(points.slice(0, index + 1), tolerance),
    ...simplify(points.slice(index), tolerance).slice(1),
  ];
}

function smoothShade(object: any, degrees: number) {
  C.view_layer.objects.active = object;
  for (const o of Array.from(D.objects) as any[]) o.select_set(o.name === object.name);
  bpy.ops.object.shade_smooth_by_angle({ angle: (degrees * Math.PI) / 180 });
}

await ba.session.reset({ width: 900, height: 1200, fps: 24 });

// Glass: one closed shell, outside then back down the inside.
const { name } = params;
const wall = outerProfile(name);
const outer = simplify(wall, 0.003);
const inner = simplify(innerProfile(name), 0.003);
// Cork seals below the lip. Include the exposed top of the rim in the render mesh.
const rim = profiles[name].closure === 'cork' ? [[inner.at(-1)![0], outer.at(-1)![1]] as const] : [];
const exterior = [...outer, ...rim];
const glass = await revolve('Glass', exterior.map(ring), SEGMENTS);
const shell = await revolve('Shell', [...exterior, ...[...inner].reverse()].map(ring), SEGMENTS);
smoothShade(glass, 60);
smoothShade(shell, 60);

// Embossed lettering, wrapped around the shoulder.
function lettering() {
  const curve = D.curves.new('Lettering', 'FONT');
  curve.body = 'CHEERS';
  curve.font = D.fonts.load('/System/Library/Fonts/Supplemental/Futura.ttc');
  curve.size = 1.5;
  curve.space_character = 1.12;
  curve.align_x = 'CENTER';
  curve.align_y = 'CENTER';
  curve.extrude = 0.05;
  curve.bevel_depth = 0.035;
  curve.bevel_resolution = 2;
  curve.resolution_u = 5;
  const text = D.objects.new('Lettering', curve);
  C.scene.collection.objects.link(text);
  C.view_layer.update();
  C.view_layer.objects.active = text;
  for (const o of Array.from(D.objects) as any[]) o.select_set(o.name === 'Lettering');
  bpy.ops.object.convert({ target: 'MESH' });
  const flat = C.view_layer.objects.active;
  D.curves.remove(curve);
  C.view_layer.objects.active = flat;
  bpy.ops.object.mode_set({ mode: 'EDIT' });
  bpy.ops.mesh.select_all({ action: 'SELECT' });
  bpy.ops.mesh.remove_doubles({ threshold: 0.002 });
  for (let x = -3; x <= 3; x += 0.2) {
    bpy.ops.mesh.select_all({ action: 'SELECT' });
    bpy.ops.mesh.bisect({ plane_co: [x, 0, 0], plane_no: [1, 0, 0] });
  }
  for (let y = -0.6; y <= 0.6; y += 0.3) {
    bpy.ops.mesh.select_all({ action: 'SELECT' });
    bpy.ops.mesh.bisect({ plane_co: [0, y, 0], plane_no: [0, 1, 0] });
  }
  bpy.ops.object.mode_set({ mode: 'OBJECT' });

  const CENTER = 11.15;
  const co = new Float32Array(flat.data.vertices.length * 3);
  flat.data.vertices.foreach_get('co', co);
  for (let i = 0; i < co.length; i += 3) {
    const y = CENTER + co[i + 1]!;
    const angle = co[i]! / 2.85;
    const [px, py, pz] = polar(wallRadius(wall, y) + co[i + 2]! - 0.03, y)(angle);
    co.set([px, py, pz], i);
  }
  flat.data.vertices.foreach_set('co', co);
  flat.data.update();
  smoothShade(flat, 40);
  return flat;
}
const flat = name === 'beer' ? lettering() : null;

// Crown cap with the standard 21 teeth.
async function crown() {
  const TEETH = 21;
  return revolve(
    'Cap',
    (
      [
        // radius, height, tooth depth
        [0, 21.16, 0],
        [0.5, 21.155, 0],
        [0.95, 21.13, 0],
        [1.22, 21.1, 0],
        [1.36, 21.04, 0],
        [1.44, 20.94, 0.0],
        [1.48, 20.82, 0.008],
        [1.505, 20.7, 0.025],
        [1.54, 20.58, 0.045],
        [1.585, 20.47, 0.065],
        [1.635, 20.38, 0.08],
        [1.64, 20.355, 0.08],
        [1.6, 20.36, 0.08],
        [1.54, 20.47, 0.06],
        [1.47, 20.65, 0.03],
        [1.43, 20.82, 0.0],
        [1.36, 20.92, 0],
        [0, 20.92, 0],
      ] as [number, number, number][]
    ).map(([r, z, tooth]) => ({
      pole: r === 0,
      at: (a: number) =>
        polar(r + tooth * Math.cos(a * TEETH) - tooth * 0.4, z - tooth * 0.35 * Math.cos(a * TEETH))(a),
    })),
    TEETH * 8
  );
}

// Radius, height, optional grip depth. Model the rolled seams as well as the flutes.
type Section = [number, number, number?];
function closure(rings: Section[], ribs = 0) {
  return revolve(
    'Cap',
    rings.map(([r, y, d = 0]) => ({
      pole: r === 0,
      at: (a: number) => polar(r - d * (1 - Math.cos(a * ribs)), y)(a),
    })),
    ribs ? ribs * 6 : SEGMENTS
  );
}

function makeCap() {
  switch (name) {
    case 'wine':
      return closure([
        [0, 18.66],
        [0.77, 18.66],
        [0.77, 20.9],
        [0.84, 20.96],
        [0.87, 21.06],
        [0.88, 21.76],
        [0.85, 21.82],
        [0.79, 21.85],
        [0, 21.85],
      ]);
    case 'grog':
      return closure([
        [0, 14.89],
        [1.12, 14.89],
        [1.13, 15.93],
        [1.39, 15.94],
        [1.44, 16.06],
        [1.58, 17.53],
        [1.56, 17.62],
        [1.47, 17.68],
        [0.72, 17.73],
        [0, 17.73],
      ]);
    case 'water':
      return closure(
        [
          [0, 20.92],
          [1.18, 20.92],
          [1.18, 19.46],
          [1.26, 19.46],
          [1.29, 19.51],
          [1.29, 19.77],
          [1.24, 19.81],
          [1.24, 19.85],
          [1.3, 19.89],
          [1.31, 20.03],
          [1.32, 20.1, 0.023],
          [1.32, 20.92, 0.023],
          [1.31, 20.99],
          [1.3, 21.08],
          [1.22, 21.18],
          [1.14, 21.19],
          [1.07, 21.15],
          [0, 21.15],
        ],
        60
      );
    case 'slurp':
      return closure(
        [
          [0, 18.55],
          [1.74, 18.55],
          [1.74, 17.08],
          [1.88, 17.08],
          [1.96, 17.14],
          [1.96, 17.34],
          [1.87, 17.42],
          [1.87, 17.49],
          [2.05, 17.57],
          [2.09, 17.66],
          [2.09, 17.78, 0.068],
          [2.09, 18.63, 0.068],
          [2.09, 18.73],
          [2.02, 18.9],
          [1.81, 19.06],
          [1.49, 19.06],
          [1.38, 19.17],
          [1.27, 19.21],
          [0, 19.21],
        ],
        28
      );
    default:
      return crown();
  }
}
const cap = await makeCap();
smoothShade(cap, 50);

const count = (object: any) => {
  object.data.calc_loop_triangles();
  return object.data.loop_triangles.length;
};

/** Edges that do not have exactly two faces. Zero means the mesh is watertight. */
const openEdges = (object: any) => {
  const uses = new Map<string, number>();
  for (const polygon of Array.from(object.data.polygons) as any[]) {
    for (const key of Array.from(polygon.edge_keys) as any[]) {
      const id = `${key[0]}-${key[1]}`;
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }
  }
  return [...uses.values()].filter((n) => n !== 2).length;
};

D.objects.get('Shell').hide_render = true;
await ba.session.save({ path: `${params.out}/${name}.blend` });
return {
  name,
  triangles: { glass: count(glass), lettering: flat && count(flat), cap: count(cap) },
  openEdges: { shell: openEdges(shell), lettering: flat && openEdges(flat), cap: openEdges(cap) },
};
