import * as THREE from 'three/webgpu';
import { mix, screenUV, smoothstep, vec3 } from 'three/tsl';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Sound } from './audio/sound';
import { PhoneMotion } from './core/motion';
import { params } from './core/params';
import { AdaptiveResolution, currentQuality } from './core/quality';
import { createPipeline } from './core/post';
import { Bubbles } from './effects/bubbles';
import { Caustics } from './effects/caustics';
import { Condensation } from './effects/condensation';
import { Lace } from './effects/lace';
import { Puddle } from './effects/puddle';
import { Label } from './bottle/label';
import { DRINKS, type Drink, type DrinkName } from './drinks';
import { createParticleView } from './fluid/debug';
import { LiquidProbe } from './fluid/probe';
import { FluidSolver } from './fluid/solver';
import { LiquidSurface } from './fluid/surface';
import { createGlassMaterial } from './materials/glass';
import { BottleOptics, absorption } from './materials/trace';
import { BottlePointer } from './physics/pointer';
import { PhysicsWorld, STEP } from './physics/world';
import { Backdrop } from './scene/backdrop';
import { createFloor, type Behind } from './scene/floor';
import { createStudioEnvironment } from './scene/studio';

const MAX_STEPS = 4;
/** Height of the liquid in the bottle, cm. */
const LEVEL = 12;

/** Normals are stored in single bytes, in a layout that WebGPU does not read directly. */
function unpack(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const packed = geometry.getAttribute('normal');
  const normals = new Float32Array(packed.count * 3);
  for (let i = 0; i < packed.count; i++) normals.set([packed.getX(i), packed.getY(i), packed.getZ(i)], i * 3);
  return geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

export class App {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 10, 200);
  readonly bottle = new THREE.Group();
  readonly physics = new PhysicsWorld();
  readonly phone = new PhoneMotion();
  readonly sound = new Sound();
  readonly solver: FluidSolver;
  readonly probe: LiquidProbe;
  readonly surface: LiquidSurface;
  readonly optics: BottleOptics;
  readonly label = new Label(DRINKS[params.drink].label);
  readonly caustics: Caustics;
  readonly bubbles: Bubbles;
  readonly condensation: Condensation;
  readonly lace: Lace;
  readonly puddle: Puddle;
  readonly pointer: BottlePointer;
  /** Frames can be stepped by hand in tests. */
  paused = false;

  private readonly backdrop: Backdrop;
  private readonly cap = new THREE.MeshStandardNodeMaterial({ metalness: 1, roughness: 0.28 });
  private readonly pipeline: THREE.RenderPipeline;
  /** The inside of the bottle is traced on its own, so the outer surface can blur and bend it. */
  private readonly interior = new THREE.Group();
  private readonly interiorScene = new THREE.Scene();
  private readonly interiorTarget = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly quality = currentQuality();
  private readonly resolution = new AdaptiveResolution(this.quality);
  private readonly size = { width: 1, height: 1 };
  /** Resolves once the first frames are on screen, with every shader compiled. */
  readonly ready: Promise<void>;
  private started: () => void = () => {};
  private frames = 0;
  private fizz = 0;
  /** How much the liquid is moving inside the bottle, 0..1. */
  private slosh = 0;
  private time = 0;
  private last = 0;

  static async create(renderer: THREE.WebGPURenderer): Promise<App> {
    const [image, model] = await Promise.all([
      new THREE.TextureLoader().loadAsync('./bg.jpg'),
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('./bottle.glb'),
    ]);
    return new App(renderer, image, model.scene);
  }

  private constructor(
    readonly renderer: THREE.WebGPURenderer,
    image: THREE.Texture,
    model: THREE.Group,
  ) {
    this.backdrop = new Backdrop(image);
    this.scene.backgroundNode = this.backdrop.color(screenUV);
    this.scene.environment = createStudioEnvironment(renderer);

    this.solver = new FluidSolver(renderer, { level: LEVEL, ...this.quality });
    this.probe = new LiquidProbe(renderer, this.solver);
    this.surface = new LiquidSurface(renderer, this.solver);
    this.bubbles = new Bubbles(renderer, this.solver, this.surface);
    this.condensation = new Condensation(renderer, this.solver, this.surface);
    this.lace = new Lace(renderer, this.surface);
    this.puddle = new Puddle(renderer);
    this.optics = new BottleOptics(this.surface, this.bubbles.grid, this.lace, this.label);
    this.caustics = new Caustics(renderer, this.optics);

    // Points above the floor belong to the wall, which the bottle does not darken.
    const behind: Behind = (uv, ground) => {
      const lit = mix(this.caustics.sample(ground), vec3(1), smoothstep(0.05, 0.3, ground.y));
      return this.puddle.wet(this.backdrop.color(uv).mul(lit), ground);
    };
    this.scene.add(createFloor(behind));

    const part = (name: string) => unpack((model.getObjectByName(name) as THREE.Mesh).geometry);
    const traced = this.optics.createMaterial(behind);
    this.interior.add(new THREE.Mesh(part('Glass'), traced), new THREE.Mesh(part('Lettering'), traced));
    this.interiorScene.add(this.interior);

    const glass = createGlassMaterial(this.interiorTarget.texture, this.condensation, this.label);
    const meshes = [
      new THREE.Mesh(part('Glass'), glass),
      new THREE.Mesh(part('Lettering'), glass),
      new THREE.Mesh(part('Cap'), this.cap),
    ];
    this.bottle.add(...meshes);
    if (new URLSearchParams(location.search).has('debug')) {
      meshes[0]!.visible = meshes[1]!.visible = false;
      this.bottle.add(createParticleView(this.solver));
    }
    this.scene.add(this.bottle);
    this.pipeline = createPipeline(renderer, this.scene, this.camera);

    this.physics.onKnock = (speed, height) => {
      this.sound.knock(speed, height > 20);
      const { x, z } = this.bottle.position;
      if (speed > 25) this.puddle.throwDrops(x, z, Math.min(1, speed / 110) * this.condensation.amount.value);
      if (speed > 45 && this.phone.active) navigator.vibrate?.(Math.min(30, speed / 5));
    };
    this.ready = new Promise((resolve) => { this.started = resolve; });
    this.warmUp();
    this.pointer = new BottlePointer(renderer.domElement, this.camera, meshes, this.physics, this.condensation);
  }

  /** Starts with a bottle that has already been out of the fridge for a while. */
  private warmUp(): void {
    this.solver.step();
    for (let i = 0; i < 12; i++) this.surface.update();
    this.condensation.amount.value = params.condensation * DRINKS[params.drink].chill;
    for (let i = 0; i < 420; i++) this.condensation.update(1 / 30);
  }

  resize(width: number, height: number): void {
    this.size.width = width;
    this.size.height = height;
    this.renderer.setPixelRatio(this.resolution.ratio);
    this.renderer.setSize(width, height);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.interiorTarget.setSize(size.x, size.y);
    this.camera.aspect = width / height;
    // Step back on narrow screens so there is always room to throw the bottle around.
    const distance = Math.max(60, 34 / this.camera.aspect);
    this.camera.position.set(0, 18, distance);
    this.camera.lookAt(0, 11.5, 0);
    this.camera.updateProjectionMatrix();
    this.backdrop.resize(this.camera.aspect);
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(15)) * distance;
    // A little narrower than the screen, which shows less of what is closer to the camera.
    this.physics.setView(halfHeight * this.camera.aspect * 0.95, 11.5 + halfHeight);
  }

  frame(now: number): void {
    if (this.paused) return;
    const delta = Math.min(0.1, (now - this.last) / 1000);
    if (this.resolution.update((now - this.last) / 1000)) {
      this.resize(this.size.width, this.size.height);
      // Fewer pixels did not help, a lighter simulation might.
      this.solver.iterations = this.resolution.helpless ? 7 : this.quality.pressureIterations;
    }
    this.last = now;
    this.advance(delta);
    this.render();
    if (++this.frames === 4) this.started();
  }

  advance(delta: number): void {
    this.time += delta;
    let steps = Math.floor(this.time / STEP);
    this.time -= steps * STEP;
    steps = Math.min(steps, MAX_STEPS);
    for (let i = 0; i < steps; i++) this.step();
    this.surface.update();
    this.bubbles.update(delta);
    this.condensation.update(delta);
    this.lace.update(delta);
    this.puddle.update(this.bottle, delta);
    this.optics.time.value += delta;
    void this.probe.update().then((ready) => {
      if (!ready) return;
      this.physics.setLiquid(this.probe.volume * 1.01, this.probe.center);
      this.slosh = Math.max(this.slosh, Math.min(1, Math.max(0, this.probe.speed - 1.5) / 28));
    });
    this.sound.update({ slosh: this.slosh, fizz: Math.min(1, this.fizz * this.bubbles.amount.value) }, delta);
    this.slosh *= Math.exp(-7 * delta);
  }

  step(): void {
    this.phone.apply(this.physics.gravity);
    this.physics.confined = this.phone.active;
    this.physics.step();
    this.solver.setMotion(this.physics.motion);
    // Knocks and shaking free the dissolved gas, which then calms down on its own.
    const agitation = this.physics.impact * 0.012 + this.physics.motion.angularAcceleration.length() * 0.00006;
    this.fizz = Math.min(1, this.fizz + Math.min(agitation, 0.05)) * Math.exp(-0.45 * STEP);
    this.solver.fizz.value = this.fizz;
    this.solver.step();
  }

  /** Changes what is in the bottle, along with its glass, cap and label. */
  setDrink(name: DrinkName): void {
    const { liquidColor, glassColor, capColor, label } = DRINKS[name];
    Object.assign(params, { drink: name, liquidColor, glassColor, capColor });
    this.label.setDesign(label);
  }

  private applyParams(): void {
    const drink: Drink = DRINKS[params.drink];
    // Colours blend over a few frames when the drink changes.
    const blend = this.frames === 0 ? 1 : 0.12;
    this.cap.color.lerp(new THREE.Color(params.capColor), blend);
    this.optics.glassAbsorption.value.lerp(absorption(params.glassColor, 0.9), blend);
    this.optics.liquidAbsorption.value.lerp(absorption(params.liquidColor, drink.depth), blend);
    this.optics.foamThin.value.lerp(new THREE.Color(drink.foamThin), blend);
    this.optics.foamThick.value.lerp(new THREE.Color(drink.foamThick), blend);

    this.condensation.amount.value = params.condensation * drink.chill;
    this.puddle.amount.value = Math.min(1, this.condensation.amount.value * 1.5);
    this.bubbles.amount.value = params.bubbles * drink.gas;
    this.solver.foamAmount.value = params.foam * drink.foam;
    this.solver.foamDecay.value = drink.foamDecay;
    this.solver.drag.value = drink.drag;
    this.lace.amount.value = drink.lace;
    this.label.amount.value = params.label ? 1 : 0;
  }

  render(): void {
    this.applyParams();
    this.physics.pose(this.bottle, this.time / STEP);
    this.interior.position.copy(this.bottle.position);
    this.interior.quaternion.copy(this.bottle.quaternion);

    this.caustics.update(this.bottle);
    this.renderer.setRenderTarget(this.interiorTarget);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.render(this.interiorScene, this.camera);
    this.renderer.setRenderTarget(null);
    this.pipeline.render();
  }
}
