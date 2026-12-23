import type { Disposer } from '@bottle/disposer';
import type { BottleOptics } from '@bottle/materials/trace';
import { QUALITY } from '@bottle/quality';
import { bodyNormal, distanceToBody } from '@bottle/shape';
import { LIGHT } from '@bottle/studio/studio';
import {
  atomicAdd,
  atomicExchange,
  Break,
  clamp,
  dot,
  exp,
  Fn,
  float,
  floor,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  ivec2,
  Loop,
  max,
  min,
  mix,
  Return,
  refract,
  smoothstep,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

type Vec3 = THREE.Node<'vec3'>;

const { size: RESOLUTION, rays: RAYS, steps: RAY_STEPS, every } = QUALITY.caustics;
/** Side of the floor area covered by the map, in cm. */
const EXTENT = 44;
/** Average more rays over time when still, so the spatial filter can stay narrow. */
const KEEP = 0.87 ** every;
const UP = new THREE.Vector3(0, 1, 0);
const _along = new THREE.Vector3();
const BEAM_WIDTH = 6.6;
const HALF_HEIGHT = 10.5;
const LIGHT_DISTANCE = 16;
// All six bottles fit in a sphere of radius 11 cm around the middle.
const BOUND = 11;
const FIXED = 1 << 12;

/**
 * Light on the floor around the bottle: the shadow, plus the light that finds its way
 * through glass and liquid. On each update a sheet of rays is refracted through the bottle
 * and splatted on the floor.
 */
export class Caustics {
  private readonly map: THREE.StorageTexture;
  private readonly splats;
  private readonly blurred;
  readonly passes: readonly THREE.ComputeNode[];

  private readonly toBottle = uniform(new THREE.Matrix4());
  private readonly fromBottle = uniform(new THREE.Matrix4());
  /** Middle of the map in world x, z. */
  private readonly center = uniform(new THREE.Vector2());
  private readonly middle = new THREE.Vector3();
  private readonly beamOrigin = uniform(new THREE.Vector3());
  private readonly beamAcross = uniform(new THREE.Vector3());
  private readonly beamAlong = uniform(new THREE.Vector3());
  private readonly beamArea = uniform(1);
  private readonly frame = uniform(0);
  private readonly history = uniform(0);
  private readonly lastRotation = new THREE.Quaternion();
  private lastHeight = 0;
  private readonly light = vec3(LIGHT.x, LIGHT.y, LIGHT.z);

  constructor(optics: BottleOptics, disposer: Disposer) {
    this.splats = disposer.buffer(instancedArray(RESOLUTION * RESOLUTION * 3, 'int')).toAtomic();
    this.blurred = disposer.buffer(instancedArray(RESOLUTION * RESOLUTION, 'vec4'));
    this.map = disposer.add(new THREE.StorageTexture(RESOLUTION, RESOLUTION));
    this.map.type = THREE.HalfFloatType;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = false;
    this.passes = [this.shoot(optics), this.blur(), this.resolve()].map((pass) => disposer.add(pass));
  }

  private shoot(optics: BottleOptics): THREE.ComputeNode {
    const [across, along] = RAYS;
    return Fn(() => {
      const i = int(instanceIndex);
      const seed = instanceIndex.add(this.frame.toUint().mul(7919)).toVar();
      const u = float(i.mod(across)).add(hash(seed)).div(across).sub(0.5);
      const v = float(i.div(across))
        .add(hash(seed.add(across * along)))
        .div(along)
        .sub(0.5);
      const start = this.beamOrigin.add(this.beamAcross.mul(u)).add(this.beamAlong.mul(v));
      const direction = this.toBottle.mul(vec4(this.light.negate(), 0)).xyz.toVar();
      const p = this.toBottle.mul(vec4(start, 1)).xyz.toVar();

      const travelled = float(0).toVar();
      const distance = float(1).toVar();
      Loop(48, () => {
        distance.assign(distanceToBody(p));
        If(distance.lessThan(0.01), () => {
          Break();
        });
        // A ray that missed the silhouette used to march all 48 steps.
        travelled.addAssign(distance);
        If(travelled.greaterThan(LIGHT_DISTANCE + BOUND), () => {
          Return();
        });
        p.addAssign(direction.mul(distance));
      });
      If(distance.greaterThan(0.02).or(optics.label.covers(p)), () => {
        Return();
      });

      const n = bodyNormal(p).toVar();
      const facing = dot(n, direction).negate().toVar();
      If(facing.lessThan(0.02), () => {
        Return();
      });
      const ray = optics.trace(
        p.sub(n.mul(0.02)),
        refract(direction, n, optics.wallIndex.reciprocal()).normalize(),
        {
          steps: RAY_STEPS,
        }
      );
      If(ray.escaped.not(), () => {
        Return();
      });

      const position = this.fromBottle.mul(vec4(ray.position, 1)).xyz.toVar();
      const heading = this.fromBottle.mul(vec4(ray.direction, 0)).xyz.toVar();
      If(heading.y.greaterThan(-0.08), () => {
        Return();
      });
      const ground = position.xz.add(heading.xz.mul(max(position.y, 0).div(heading.y.negate())));
      const texel = ivec2(floor(ground.sub(this.center).div(EXTENT).add(0.5).mul(RESOLUTION))).toVar();
      const outside = texel.x
        .lessThan(0)
        .or(texel.y.lessThan(0))
        .or(texel.x.greaterThanEqual(RESOLUTION))
        .or(texel.y.greaterThanEqual(RESOLUTION));
      If(outside, () => {
        Return();
      });

      const transmitted = smoothstep(0, 0.3, facing);
      const energy = this.beamArea.div(across * along).div((EXTENT / RESOLUTION) ** 2 * LIGHT.y);
      const slot = texel.x.add(texel.y.mul(RESOLUTION)).mul(3).toVar();
      const amount = ray.light.mul(energy).mul(transmitted).mul(FIXED).toVar();
      atomicAdd(this.splats.element(slot), int(amount.x));
      atomicAdd(this.splats.element(slot.add(1)), int(amount.y));
      atomicAdd(this.splats.element(slot.add(2)), int(amount.z));
    })().compute(across * along) as THREE.ComputeNode;
  }

  /** Collects the splats and mixes them into the previous frames. */
  private blur(): THREE.ComputeNode {
    return Fn(() => {
      const slot = int(instanceIndex).mul(3);
      const take = (k: number) =>
        float(atomicExchange(this.splats.element(slot.add(k)), int(0))).div(FIXED);
      const fresh = vec4(take(0), take(1), take(2), 0);
      const old = this.blurred.element(instanceIndex);
      old.assign(mix(fresh, old, this.history));
    })().compute(RESOLUTION * RESOLUTION) as THREE.ComputeNode;
  }

  private resolve(): THREE.ComputeNode {
    return Fn(() => {
      const x = int(instanceIndex).mod(RESOLUTION).toVar();
      const y = int(instanceIndex).div(RESOLUTION).toVar();
      const pixel = uvec2(x.toUint(), y.toUint());
      // The map fades to white at its border. Never read a neighbour outside it.
      const border = x
        .equal(0)
        .or(y.equal(0))
        .or(x.equal(RESOLUTION - 1))
        .or(y.equal(RESOLUTION - 1));
      If(border, () => {
        textureStore(this.map, pixel, vec4(1)).toWriteOnly();
        Return();
      });
      const ground = vec2(float(x).add(0.5), float(y).add(0.5))
        .div(RESOLUTION)
        .sub(0.5)
        .mul(EXTENT)
        .add(this.center);

      const sum = vec3(0).toVar();
      let total = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const weight = Math.exp(-(dx * dx + dy * dy) / 1.8);
          total += weight;
          const n = x.add(dx).add(y.add(dy).mul(RESOLUTION));
          sum.addAssign(this.blurred.element(n).xyz.mul(weight));
        }
      }
      const caustic = sum.div(total);

      // Soft shadow of the outline: how close does the way to the light pass by the glass?
      const p = this.toBottle.mul(vec4(ground.x, 0.02, ground.y, 1)).xyz.toVar();
      const direction = this.toBottle.mul(vec4(this.light, 0)).xyz.toVar();
      const toMiddle = vec3(0, HALF_HEIGHT, 0).sub(p);
      const closest = dot(toMiddle, direction).toVar();
      const offset = toMiddle.sub(direction.mul(closest)).toVar();
      // Include the penumbra even for bottles high above the floor.
      const reach = closest.add(BOUND + 3).toVar();
      const radius = reach
        .mul(0.07)
        .add(BOUND + 0.15)
        .toVar();
      const travelled = float(0.05).toVar();
      const open = float(1).toVar();
      If(dot(offset, offset).lessThan(radius.mul(radius)), () => {
        Loop(40, () => {
          const d = distanceToBody(p.add(direction.mul(travelled))).toVar();
          open.assign(min(open, d.div(travelled.mul(0.07).add(0.1))));
          travelled.addAssign(clamp(d.abs(), 0.12, 8));
          If(open.lessThan(-1).or(travelled.greaterThan(reach)), () => {
            Break();
          });
        });
      });
      const sun = smoothstep(-1, 1, open);
      // A tight contact under the glass, inside the softer studio occlusion.
      const near = exp(max(distanceToBody(p), 0).mul(-0.75)).toVar();
      const contact = near.mul(near.mul(near).mul(0.27).add(0.43)).oneMinus();

      const lit = caustic.add(sun);
      const edge = max(ground.x.sub(this.center.x).abs(), ground.y.sub(this.center.y).abs()).div(EXTENT);
      const value = lit.mul(0.46).add(0.54).mul(contact);
      textureStore(
        this.map,
        pixel,
        vec4(mix(value, vec3(1), smoothstep(0.42, 0.5, edge)), 1)
      ).toWriteOnly();
    })().compute(RESOLUTION * RESOLUTION) as THREE.ComputeNode;
  }

  /** Follow the bottle even between map updates on low and medium. */
  follow(bottle: THREE.Object3D): void {
    const middle = this.middle.set(0, HALF_HEIGHT, 0).applyMatrix4(bottle.matrixWorld);
    const drop = middle.y / LIGHT.y;
    this.center.value.set(middle.x - LIGHT.x * drop * 0.6, middle.z - LIGHT.z * drop * 0.6);
  }

  /** Neither bubbles nor condensation participate in these rays. When both the
   * liquid and the bottle are still the last map is valid, including its noise. */
  prepare(bottle: THREE.Object3D, asleep: boolean, reset: boolean): boolean {
    if (asleep && !reset && this.fromBottle.value.equals(bottle.matrixWorld)) return false;
    this.fromBottle.value.copy(bottle.matrixWorld);
    this.toBottle.value.copy(bottle.matrixWorld).invert();
    this.frame.value = (this.frame.value + 1) % 1024;

    // The map already follows horizontal translation. Turning or lifting the
    // bottle changes where light focuses within it, so trust older rays less.
    const height = this.middle.y;
    const turn = 1 - Math.abs(this.lastRotation.dot(bottle.quaternion));
    const lift = height - this.lastHeight;
    this.history.value = reset ? 0 : KEEP / (1 + 550 * turn + 0.4 * lift * lift);
    this.lastRotation.copy(bottle.quaternion);
    this.lastHeight = height;
    const along = _along.copy(UP).transformDirection(bottle.matrixWorld);

    // The smallest rectangle, seen from the light, that contains the bottle.
    along.addScaledVector(LIGHT, -along.dot(LIGHT));
    const tilt = along.length();
    if (tilt < 1e-3) along.set(1, 0, 0).addScaledVector(LIGHT, -LIGHT.x);
    along.normalize();
    const length = tilt * (2 * HALF_HEIGHT) + BEAM_WIDTH;
    this.beamAcross.value.crossVectors(along, LIGHT).multiplyScalar(BEAM_WIDTH);
    this.beamAlong.value.copy(along).multiplyScalar(length);
    this.beamOrigin.value.copy(this.middle).addScaledVector(LIGHT, LIGHT_DISTANCE);
    this.beamArea.value = BEAM_WIDTH * length;
    return true;
  }

  /** Light reaching a point on the floor, 1 = unobstructed. */
  readonly sample = (ground: Vec3): Vec3 => {
    const uv = ground.xz.sub(this.center).div(EXTENT).add(0.5);
    const inside = uv.x
      .greaterThan(0)
      .and(uv.y.greaterThan(0))
      .and(uv.x.lessThan(1))
      .and(uv.y.lessThan(1));
    return inside.select(texture(this.map, uv).level(float(0)).rgb, vec3(1));
  };
}
