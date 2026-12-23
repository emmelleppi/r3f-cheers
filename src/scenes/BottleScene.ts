import type { LoadedGltfAsset } from '@backends/three-webgpu/GltfLoader';
import type { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import { Sound } from '@bottle/audio/sound';
import { Disposer } from '@bottle/disposer';
import { Bubbles } from '@bottle/effects/bubbles';
import { Caustics } from '@bottle/effects/caustics';
import { Condensation } from '@bottle/effects/condensation';
import { Lace } from '@bottle/effects/lace';
import { Puddle } from '@bottle/effects/puddle';
import { createParticleView } from '@bottle/fluid/debug';
import type { Fill, Pour } from '@bottle/fluid/fill';
import { CELLS } from '@bottle/fluid/grid';
import { FoamHead } from '@bottle/fluid/head';
import { LiquidProbe } from '@bottle/fluid/probe';
import { Rest } from '@bottle/fluid/rest';
import { FluidSolver, FOAM_SWELL } from '@bottle/fluid/solver';
import { LiquidSurface } from '@bottle/fluid/surface';
import { Label } from '@bottle/label/label';
import { CapMaterial } from '@bottle/materials/cap';
import { createGlassMaterial } from '@bottle/materials/glass';
import { disposeNoise } from '@bottle/materials/noise';
import { absorption, BottleOptics } from '@bottle/materials/trace';
import { createWearMap } from '@bottle/materials/wear';
import { PhoneMotion } from '@bottle/physics/phone';
import { BottlePointer } from '@bottle/physics/pointer';
import { MotionAverage, PhysicsWorld, STEP } from '@bottle/physics/world';
import { QUALITY, QUALITY_NAME, QUALITY_NAMES, switchQuality } from '@bottle/quality';
import { disposeShape, setShape } from '@bottle/shape';
import { ComputeStage, RenderStage } from '@bottle/stages';
import { state } from '@bottle/state';
import { Backdrop } from '@bottle/studio/backdrop';
import { type Behind, createFloor } from '@bottle/studio/floor';
import { createControls } from '@bottle/ui/controls';
import type { Engine } from '@core/Engine';
import type { FrameContext, SceneController, SceneProfile, ViewportMetrics } from '@core/Types';
import { profiles } from '@profile';
import { dot, float, mix, screenUV, smoothstep, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { DRINKS, type Drink, type DrinkName, LOOK, type Magic, NO_MAGIC } from './sceneConfig';

/** At most this many physics steps in a frame: a slow device sees slower motion, not slower frames. */
const MAX_STEPS = 4;
/** Apparent gravity in cm/s² and spin in 1/s beyond which the liquid needs short steps, and for how many. */
const ROUGH_ACCELERATION = 500;
const ROUGH_SPIN = 5;
const ROUGH_STEPS = 60;
/** Extra drag on the liquid, 1/s, when nobody has moved the bottle for a while. */
const CALM_DRAG = 5;
/** Steps of the liquid before the first frame. */
const SETTLE_STEPS = 60;
const SETTLE_BATCH = 10;
/** Frames of the condensation simulated before the first one is shown. */
const COLD_FRAMES = 420;
const COLD_BATCH = 30;

const _color = new THREE.Color();
const _absorption = new THREE.Vector3();
const _glow = new THREE.Vector3();
const _shed = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _kick = new THREE.Vector3();
const _twist = new THREE.Vector3();

/** Normals are stored in single bytes, in a layout that WebGPU does not read directly. */
function unpack(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const packed = geometry.getAttribute('normal');
  const normals = new Float32Array(packed.count * 3);
  for (let i = 0; i < packed.count; i++) {
    normals.set([packed.getX(i), packed.getY(i), packed.getZ(i)], i * 3);
  }
  return geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

/** A bottle of something cold, to pick up, throw and shake. */
export class BottleScene implements SceneController {
  profile?: SceneProfile;
  readonly physics = new PhysicsWorld();
  readonly phone = new PhoneMotion();
  readonly sound: Sound;

  private pointer!: BottlePointer;
  solver!: FluidSolver;
  probe!: LiquidProbe;

  private readonly disposer = new Disposer();
  private readonly motion = new MotionAverage();
  private readonly foamHead = new FoamHead();
  readonly rest = new Rest();
  private readonly bottle = new THREE.Group();
  private readonly cap = new CapMaterial();
  private readonly models = new Map<DrinkName, { outside: THREE.Mesh[]; inside: THREE.Mesh[] }>();
  private readonly downloads = new Map<DrinkName, Promise<void>>();
  private selection = 0;
  private traced!: THREE.NodeMaterial;
  private glass!: THREE.NodeMaterial;
  private particles = false;
  private readonly targets: THREE.Mesh[] = [];
  private cancelFill?: () => void;
  private initialFill?: Fill;
  /** Light that a shining drink sheds on what is around it, and where it comes from. */
  private readonly lamp = uniform(new THREE.Vector3());
  private readonly lampAt = uniform(new THREE.Vector3());

  private surface!: LiquidSurface;
  private bubbles!: Bubbles;
  private condensation!: Condensation;
  private lace!: Lace;
  private puddle!: Puddle;
  private optics!: BottleOptics;
  private caustics!: Caustics;
  private label!: Label;
  private backdrop!: Backdrop;
  private floor!: THREE.Mesh;
  private controls: ReturnType<typeof createControls> | null = null;

  /** The inside of the bottle is traced on its own, so the outer surface can blur and bend it. */
  private readonly inside = new THREE.Group();
  private readonly insideScene = new THREE.Scene();
  private readonly insideTarget = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });

  private stages!: Record<
    'liquid' | 'bubbles' | 'condensation' | 'lace' | 'puddle' | 'caustics' | 'probe',
    ComputeStage
  >;
  private insideStage!: RenderStage;
  /** Compute passes of the current frame, submitted together. */
  private readonly batch: THREE.ComputeNode[] = [];

  private time = 0;
  private tick = 0;
  private fizz = 0;
  /** How much the liquid is moving inside the bottle, 0..1. */
  private slosh = 0;
  private swing = 1;
  /** Physics steps left before the liquid goes back to long steps. */
  private rough = 0;

  constructor(
    private readonly engine: Engine,
    private readonly backend: ThreeWebGPUBackend
  ) {
    this.sound = new Sound(engine.audio);
  }

  preInit(): void {
    const { assets, settings } = this.engine;
    assets.queue({
      id: 'cavity',
      weight: 2,
      load: async () => {
        const fill = await this.prepareFill(state.drink);
        if (fill) this.initialFill = fill;
      },
    });
    this.queueModel(state.drink);
    assets.queue({ id: 'fonts', weight: 1, load: () => Label.preload(DRINKS[state.drink].label) });
    assets.queue({
      id: 'wall',
      weight: 2,
      load: () => new THREE.TextureLoader().loadAsync(`${settings.assetsBaseUrl}bg.jpg`),
    });
  }

  private queueModel(name: DrinkName): void {
    const file = name === 'beer' ? 'bottle' : `bottle-${name}`;
    this.backend.queueGltf(
      this.engine.assets,
      name,
      `${this.engine.settings.assetsBaseUrl}${file}.glb`,
      { weight: 1 }
    );
  }

  /** Fetch only the selected bottle, in parallel with the worker preparing its contents. */
  private async loadModel(name: DrinkName): Promise<void> {
    const { assets } = this.engine;
    if (assets.has(name)) return;
    let task = this.downloads.get(name);
    if (!task) {
      this.queueModel(name);
      task = assets.loadAll().finally(() => this.downloads.delete(name));
      this.downloads.set(name, task);
    }
    await task;
  }

  /** Build the cut cells off the UI thread. A later selection supersedes the pending one. */
  private prepareFill(name: DrinkName): Promise<Fill | null> {
    this.cancelFill?.();
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./bottle/fluid/fill.worker.ts', import.meta.url), {
        type: 'module',
      });
      const stop = () => {
        worker.terminate();
        this.cancelFill = undefined;
      };
      this.cancelFill = () => {
        stop();
        resolve(null);
      };
      worker.onmessage = ({ data }: MessageEvent<Fill>) => {
        stop();
        resolve(data);
      };
      worker.onerror = (event) => {
        stop();
        reject(new Error(event.message));
      };
      worker.postMessage({
        name,
        level: LOOK.level,
        head: DRINKS[name].head,
        cell: QUALITY.cell,
        particlesPerCell: QUALITY.particlesPerCell,
        count: this.solver?.count,
      } satisfies Pour);
    });
  }

  init(): void {
    const { backend, disposer, engine } = this;
    const { renderer, scene, cameraRig } = backend;
    const { camera, post } = LOOK;

    Object.assign(backend.defaultPostProfile, post);
    Object.assign(cameraRig, {
      baseFov: camera.fov,
      preserveHorizontalFov: false,
      useParallax: false,
      useBrownian: false,
    });
    Object.assign(cameraRig.camera, { fov: camera.fov, near: camera.near, far: camera.far });

    this.backdrop = new Backdrop(engine.assets.get<THREE.Texture>('wall'));
    scene.backgroundNode = this.backdrop.color(screenUV);

    this.label = disposer.add(new Label(DRINKS[state.drink].label));
    setShape(this.initialFill!);
    this.solver = new FluidSolver(QUALITY, disposer, this.initialFill!);
    this.initialFill = undefined;
    this.foamHead.pour(DRINKS[state.drink]);
    this.surface = new LiquidSurface(this.solver, disposer);
    this.probe = disposer.add(new LiquidProbe(renderer, this.solver, disposer));
    this.bubbles = new Bubbles(this.solver, this.surface, disposer, state.drink);
    this.condensation = new Condensation(this.solver, this.surface, disposer, state.drink);
    this.lace = new Lace(this.surface, disposer, state.drink);
    this.puddle = new Puddle(disposer);
    this.optics = new BottleOptics(this.surface, this.bubbles.grid, this.lace, this.label);
    this.caustics = new Caustics(this.optics, disposer);

    // Points above the floor belong to the wall, which the bottle does not darken.
    const behind: Behind = (uv, ground) => {
      const lit = mix(this.caustics.sample(ground), vec3(1), smoothstep(0.05, 0.3, ground.y));
      const away = ground.sub(this.lampAt);
      const lamp = this.lamp.mul(float(30).div(dot(away, away).add(30)));
      return this.puddle.wet(this.backdrop.color(uv).mul(lit.add(lamp)), ground);
    };
    this.createMeshes(behind);
    this.showBottle(state.drink);
    this.createStages();
    this.connect(this.targets);
    this.setupDebugGui();
    this.queueWarmup();
  }

  private createMeshes(behind: Behind): void {
    const { disposer } = this;
    const { scene } = this.backend;

    this.floor = createFloor(behind);
    disposer.add(this.floor.geometry);
    disposer.add(this.floor.material as THREE.Material);
    scene.add(this.floor);

    this.traced = disposer.add(this.optics.createMaterial(behind));
    this.insideScene.add(this.inside);
    disposer.add(this.insideTarget);

    this.glass = disposer.add(
      createGlassMaterial(
        this.insideTarget.texture,
        this.condensation,
        this.label,
        this.cap,
        this.optics.wallIndex,
        disposer.add(createWearMap())
      )
    );
    disposer.add(this.cap);
    this.particles =
      this.engine.settings.debug && new URLSearchParams(window.location.search).has('particles');
    scene.add(this.bottle);
    if (this.particles) {
      const view = createParticleView(this.solver);
      disposer.add(view.geometry);
      disposer.add(view.material as THREE.Material);
      this.bottle.add(view);
    }
  }

  private showBottle(name: DrinkName): void {
    if (!this.models.has(name)) {
      const model = this.engine.assets.get<LoadedGltfAsset>(name).scene;
      const part = (key: string) => unpack((model.getObjectByName(key) as THREE.Mesh).geometry);
      const parts = [part('Glass')];
      if (model.getObjectByName('Lettering')) parts.push(part('Lettering'));
      const inside = parts.map((geometry) => new THREE.Mesh(geometry, this.traced));
      const outside: THREE.Mesh[] = parts.map((geometry) => new THREE.Mesh(geometry, this.glass));
      if (this.particles) for (const mesh of outside) mesh.visible = false;
      outside.push(new THREE.Mesh(part('Cap'), this.cap));
      this.models.set(name, { inside, outside });
    }
    const { inside, outside } = this.models.get(name)!;
    this.inside.clear().add(...inside);
    for (const mesh of this.targets) this.bottle.remove(mesh);
    this.targets.length = 0;
    this.targets.push(...outside);
    this.bottle.add(...outside);
    this.cap.setBottle(name);
    this.optics.wallIndex.value = profiles[name].closure === 'screw' ? 1.57 : 1.52;
    this.label.setBottle(name);
    this.physics.setBottle(name);
  }

  private createStages(): void {
    const { renderer, prePasses } = this.backend;
    const { condensation, lace, puddle, caustics, probeEvery, physicsPerStep } = QUALITY;
    const stage = (
      id: string,
      label: string,
      passes: readonly THREE.ComputeNode[],
      every = 1,
      offset = 0
    ) => new ComputeStage(id, label, passes, renderer, every, offset);

    this.stages = {
      liquid: stage('liquid', 'Liquid', [...this.solver.passes, ...this.surface.passes]),
      bubbles: stage('bubbles', 'Bubbles', this.bubbles.passes),
      condensation: stage('condensation', 'Condensation', this.condensation.passes, condensation.every),
      caustics: stage('caustics', 'Caustics', this.caustics.passes, caustics.every, 1),
      lace: stage('lace', 'Foam lace', this.lace.passes, lace.every, 1),
      puddle: stage('puddle', 'Puddle', this.puddle.passes, puddle.every, 3),
      probe: stage('probe', 'Probe', this.probe.passes, probeEvery, 2),
    };
    // At 60 frames per second, while the bottle is calm.
    const liquidSteps = Math.ceil(1 / 60 / STEP / physicsPerStep);
    this.stages.liquid.perFrame = liquidSteps;
    this.insideStage = new RenderStage('inside', 'Inside (rays)', () => this.renderInside());
    prePasses.push(() => {
      if (this.insideStage.enabled) this.insideStage.submit();
    });
    const screen = new RenderStage('screen', 'Scene and post', () => this.backend.renderAgain());

    this.profile = {
      stages: [...Object.values(this.stages), this.insideStage, screen],
      info: {
        quality: QUALITY_NAME,
        particles: this.solver.count,
        cells: CELLS,
        iterations: QUALITY.pressureIterations,
        liquidSteps,
        insideScale: QUALITY.insideScale,
        get drink() {
          return state.drink;
        },
      },
      stress: () => {
        this.swing = -this.swing;
        this.physics.kick(_kick.set(this.swing * 90, 70, 0), _twist.set(0, 0, this.swing * -7));
      },
    };
  }

  /** Connects the bottle to the person and to the sounds. */
  private connect(meshes: THREE.Mesh[]): void {
    const { engine, physics, probe } = this;
    const { camera } = this.backend.cameraRig;
    this.pointer = new BottlePointer(engine.canvas, camera, meshes, physics);
    if (!engine.settings.hideUi) this.controls = createControls(this, this.backend);

    physics.onKnock = (speed, height) => {
      const { cap, closure } = profiles[state.drink];
      this.sound.knock(speed, height >= cap[0]![1], closure);
      const { x, z } = this.bottle.position;
      if (speed > 25) {
        this.puddle.throwDrops(x, z, Math.min(1, speed / 110) * this.condensation.amount.value);
      }
      if (speed > 45 && this.phone.active) navigator.vibrate?.(Math.min(30, speed / 5));
    };
    probe.onRead = () => {
      // Foam takes room but weighs nothing.
      physics.setLiquid((probe.volume * 1.01) / (1 + FOAM_SWELL * probe.foam), probe.center);
      this.slosh = Math.max(this.slosh, Math.min(1, Math.max(0, probe.speed - 1.5) / 28));
    };
  }

  /** One piece of work per frame, so the loading screen stays alive while shaders compile. */
  private queueWarmup(): void {
    const { warmup, settings } = this.engine;
    const { renderer } = this.backend;
    warmup.add({
      label: 'liquid',
      run: () => {
        this.syncState(1);
        this.surface.prepare(0, this.optics.lumpy.value > 0);
        this.solver.prepare(STEP);
        this.stages.liquid.submit();
        for (let i = 0; i < 12; i++) renderer.compute(this.surface.passes as THREE.ComputeNode[]);
        return this.backend.gpuIdle();
      },
    });
    // The foam swells and the surface settles before anyone sees them.
    for (let done = 0; done < SETTLE_STEPS; done += SETTLE_BATCH) {
      warmup.add({
        label: 'liquid',
        run: () => {
          for (let i = 0; i < SETTLE_BATCH; i++)
            renderer.compute(this.solver.passes as THREE.ComputeNode[]);
          return this.backend.gpuIdle();
        },
      });
    }
    // The bottle has already been out of the fridge for a while.
    const coldFrames = DRINKS[state.drink].chill > 0 ? COLD_FRAMES : 0;
    for (let done = 0; done < coldFrames; done += COLD_BATCH) {
      warmup.add({
        label: 'condensation',
        run: () => {
          for (let i = 0; i < COLD_BATCH; i++) {
            this.condensation.prepare(1 / 30);
            this.stages.condensation.submit();
          }
          return this.backend.gpuIdle();
        },
      });
    }
    // A fixed clock shows the scene as it is after that many seconds.
    const frames = Math.round((settings.fixTime ?? 0) * 60);
    for (let done = 0; done < frames; done += 10) {
      warmup.add({
        label: 'fixed time',
        run: async () => {
          for (let i = 0; i < 10; i++) {
            this.advance(1 / 60);
            renderer.compute(this.batch);
            await this.probe.read();
          }
        },
      });
    }
    // Everything runs once here, or the first visible frames would stop to compile it.
    for (const stage of Object.values(this.stages)) {
      warmup.add({
        label: stage.id,
        run: () => {
          if (settings.fixTime === null) stage.submit();
          return this.backend.gpuIdle();
        },
      });
    }
    warmup.add({
      label: 'inside',
      run: () => {
        this.place();
        this.insideStage.submit();
        return this.backend.gpuIdle();
      },
    });
    warmup.add({
      label: 'screen',
      run: () => {
        this.backend.preUpdate(0, 0);
        this.backend.render(0);
        return this.backend.gpuIdle();
      },
    });
  }

  resize(viewport: ViewportMetrics): void {
    // The engine also measures the screen before `init`, and again right after it.
    if (!this.stages) return;
    const { camera } = LOOK;
    const { cameraRig } = this.backend;
    // Step back on narrow screens so there is always room to throw the bottle around.
    const distance = Math.max(camera.distance, camera.minWidth / viewport.aspect);
    cameraRig.basePosition.set(0, camera.height, distance);
    cameraRig.target.set(0, camera.lookAt, 0);
    cameraRig.resize(viewport);
    cameraRig.update(0, this.engine.input);

    const { insideScale } = QUALITY;
    this.insideTarget.setSize(
      Math.ceil(viewport.renderWidth * insideScale),
      Math.ceil(viewport.renderHeight * insideScale)
    );
    this.backdrop.resize(viewport.aspect);
    this.controls?.resize();
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * distance;
    // A little narrower than the screen, which shows less of what is closer to the camera.
    this.physics.setView(halfHeight * viewport.aspect * 0.95, camera.lookAt + halfHeight);
  }

  update({ dt }: FrameContext): void {
    this.backend.cameraRig.update(dt, this.engine.input);
    if (dt > 0) {
      this.controls?.update(dt, this.engine.input, this.engine.motion.prefersReducedMotion);
      this.advance(dt);
      for (const pass of this.batch) this.backend.enqueueCompute(pass);
    }
  }

  postUpdate({ dt }: FrameContext): void {
    if (dt > 0 && this.batch.includes(this.probe.passes[0]!)) void this.probe.read();
  }

  /** Moves everything forward and leaves in `batch` the compute passes to submit. */
  private advance(dt: number): void {
    const { batch, stages, tick } = this;
    this.tick++;
    batch.length = 0;

    this.time += dt;
    const wanted = Math.floor(this.time / STEP);
    this.time -= wanted * STEP;
    const steps = Math.min(wanted, MAX_STEPS);
    const { rest } = this;
    const waking = rest.asleep;
    if (steps > 0) {
      this.motion.reset();
      for (let i = 0; i < steps; i++) this.stepPhysics();
      rest.update(steps * STEP, this.motion, this.foamHead.settled);
      if (stages.liquid.enabled && !rest.asleep) this.stepLiquid(steps);
    }
    this.foamHead.update(dt, this.probe.foam, this.fizz, DRINKS[state.drink]);
    this.syncState(1 - Math.exp(-7.7 * dt));
    this.place();

    if (stages.liquid.enabled && !rest.asleep) {
      this.surface.prepare(steps * STEP, this.optics.lumpy.value > 0, waking);
      batch.push(...this.surface.passes);
    }
    this.run(stages.bubbles, tick, dt, this.bubbles);
    if (this.condensation.amount.value > 0) this.run(stages.condensation, tick, dt, this.condensation);
    this.run(stages.lace, tick, dt, this.lace);
    if (this.puddle.amount.value > 0 && stages.puddle.isDue(tick, dt)) {
      this.puddle.prepare(this.bottle, stages.puddle.elapsed);
      this.add(stages.puddle);
    }
    if (stages.caustics.enabled) {
      this.caustics.follow(this.bottle);
      const reset = stages.caustics.dirty;
      // The debug panel can change the label or absorption even at rest.
      const still = rest.asleep && !this.engine.settings.debug;
      if (stages.caustics.isDue(tick, dt) && this.caustics.prepare(this.bottle, still, reset)) {
        this.add(stages.caustics);
      }
    }
    if (stages.probe.isDue(tick, dt) && !rest.asleep) this.add(stages.probe);

    this.optics.time.value += dt;
    if (this.optics.swirl.value > 0) {
      const agitation = this.optics.lumpy.value * Math.min(1, this.fizz + this.slosh);
      this.surface.driftClouds(dt, this.optics.surfaceUp.value, agitation);
    }
    const sizzle = Math.min(1, this.fizz * this.bubbles.amount.value + this.magic.sizzle);
    this.sound.update(this.slosh, sizzle, dt);
    this.slosh *= Math.exp(-7 * dt);
  }

  private stepPhysics(): void {
    const { physics } = this;
    this.phone.apply(physics.gravity);
    physics.confined = this.phone.active;
    physics.step();
    this.motion.add(physics.motion);
    // Knocks and shaking free the dissolved gas, which then calms down on its own.
    const agitation = physics.impact * 0.012 + physics.motion.angularAcceleration.length() * 0.00006;
    this.fizz = Math.min(1, this.fizz + Math.min(agitation, 0.05)) * Math.exp(-0.45 * STEP);
  }

  /**
   * The liquid takes as few steps as the quality level allows. All of them share one submit, so
   * they also share the motion of the bottle, averaged over the frame.
   */
  private stepLiquid(physicsSteps: number): void {
    const { motion, solver } = this;
    // Long steps lose volume when the bottle is shaken hard: take short ones until it calms down.
    const violent =
      motion.gravity.length() > ROUGH_ACCELERATION || motion.angularVelocity.length() > ROUGH_SPIN;
    this.rough = violent ? ROUGH_STEPS : Math.max(0, this.rough - physicsSteps);
    const perStep = this.rough > 0 ? 1 : QUALITY.physicsPerStep;
    const count = Math.min(QUALITY.maxLiquidSteps, Math.ceil(physicsSteps / perStep));
    solver.setMotion(motion);
    solver.prepare((physicsSteps * STEP) / count);
    for (let i = 0; i < count; i++) {
      for (const pass of solver.passes) this.batch.push(pass);
    }
  }

  private run(
    stage: ComputeStage,
    tick: number,
    dt: number,
    effect: { prepare(delta: number): void }
  ): void {
    if (!stage.isDue(tick, dt)) return;
    effect.prepare(stage.elapsed);
    this.add(stage);
  }

  private add(stage: ComputeStage): void {
    stage.elapsed = 0;
    for (const pass of stage.passes) this.batch.push(pass);
  }

  private place(): void {
    const { bottle, inside } = this;
    this.physics.pose(bottle, this.time / STEP);
    bottle.updateMatrixWorld();
    inside.position.copy(bottle.position);
    inside.quaternion.copy(bottle.quaternion);
    bottle.localToWorld(this.lampAt.value.set(0, 5, 0));
  }

  private renderInside(): void {
    const { renderer, cameraRig } = this.backend;
    renderer.setRenderTarget(this.insideTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.render(this.insideScene, cameraRig.camera);
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(null);
  }

  /** Changes what is in the bottle, along with its glass, cap and label. */
  async setDrink(name: DrinkName): Promise<void> {
    const selection = ++this.selection;
    if (name === state.drink) {
      this.cancelFill?.();
      return;
    }
    const { liquidColor, glassColor, capColor, label } = DRINKS[name];
    const [fill] = await Promise.all([
      this.prepareFill(name),
      this.loadModel(name),
      Label.preload(label),
    ]);
    if (!fill || selection !== this.selection) return;
    Object.assign(state, { drink: name, liquidColor, glassColor, capColor });
    this.showBottle(name);
    setShape(fill);
    this.solver.refill(fill);
    this.bubbles.setBottle(name);
    this.condensation.setBottle(name);
    this.puddle.clear();
    // Refresh both maps on the first frame, even when their usual turn is later.
    this.stages.condensation.dirty = true;
    this.stages.puddle.dirty = true;
    this.stages.lace.dirty = true;
    this.stages.caustics.dirty = true;
    this.lace.setBottle(name);
    this.rest.wake(this.physics.motion);
    this.fizz = 0;
    this.probe.foam = 0;
    this.label.setDesign(label);
    this.foamHead.pour(DRINKS[name]);
    this.syncState(1);
    this.engine.debugGui?.instance?.refresh();
  }

  private get magic() {
    const drink: Drink = DRINKS[state.drink];
    return { ...NO_MAGIC, ...drink.magic };
  }

  /** Uniforms follow `state`. Colours blend by `amount`, 1 = at once. */
  private syncState(amount: number): void {
    const drink: Drink = DRINKS[state.drink];
    const { optics, condensation, solver, magic } = this;
    this.cap.paint.value.lerp(_color.set(state.capColor), amount);
    optics.glassAbsorption.value.lerp(absorption(state.glassColor, 0.9, _absorption), amount);
    optics.liquidAbsorption.value.lerp(absorption(state.liquidColor, drink.depth, _absorption), amount);
    // Seen through any depth, what comes back adds up to `body`.
    _color.set(drink.body);
    _glow.set(_color.r, _color.g, _color.b);
    const shine = magic.glow > 1 ? magic.glow * (1 + 0.5 * this.fizz) : 1;
    this.lamp.value.lerp(_shed.copy(_glow).multiplyScalar(Math.max(0, shine - 1)), amount);
    _glow.multiply(_absorption).multiplyScalar(shine);
    optics.liquidGlow.value.lerp(_glow, amount);
    optics.foamThin.value.lerp(_color.set(drink.foamThin), amount);
    optics.foamThick.value.lerp(_color.set(drink.foamThick), amount);

    condensation.amount.value = state.condensation * drink.chill;
    this.puddle.amount.value = Math.min(1, condensation.amount.value * 1.5);
    this.bubbles.amount.value = state.bubbles * drink.gas;
    solver.foamAmount.value = state.foam * drink.foam;
    optics.foamGrain.value.set(drink.bubbleSize, drink.bubbleGaps);
    solver.foamRoom.value = this.foamHead.room;
    solver.foamFeed.value = this.foamHead.feed;
    solver.foamCollapse.value = this.foamHead.collapse;
    solver.fizz.value = this.fizz;
    solver.drag.value = drink.drag + CALM_DRAG * this.rest.calm;
    this.surface.calm.value = this.rest.calm;
    this.bubbles.restless.value = drink.restless;
    this.bubbles.carried.value = 1 - this.rest.calm;
    this.bubbles.foaming.value = this.rest.asleep ? 0 : 1;
    this.lace.amount.value = drink.lace;
    this.lace.slime.value = magic.slime;
    solver.thickness.value = magic.thickness;
    this.label.corroded.value = magic.corroded;
    this.syncFumes(magic, amount);
    this.label.amount.value = state.label ? 1 : 0;
  }

  private syncFumes(magic: Magic, amount: number): void {
    const { optics, bottle, probe } = this;
    optics.swirl.value = magic.swirl;
    optics.lumpy.value = magic.lumpy;
    _color.set(magic.fumesColor);
    const density = magic.fumes * (0.8 + 2 * this.fizz);
    const next = THREE.MathUtils.lerp(optics.fumes.value.w, density, amount);
    // Exactly 0 when there are none, so that the shader can skip them.
    optics.fumes.value.set(_color.r, _color.g, _color.b, next < 0.002 ? 0 : next);
    const up = _kick.set(0, 1, 0).applyQuaternion(_turn.copy(bottle.quaternion).invert());
    // From the middle of the liquid to its surface: half its height standing, its radius lying down.
    const level = probe.center.dot(up) + THREE.MathUtils.lerp(2, LOOK.level / 2, Math.abs(up.y));
    optics.surfaceUp.value.set(up.x, up.y, up.z, level);
  }

  private setupDebugGui(): void {
    const gui = this.engine.debugGui;
    const folder = gui?.addFolder('05 · Bottle', true);
    if (!gui || !folder) return;
    // Dragging belongs to the bottle. The camera folder can give it back to the orbit controls.
    this.backend.cameraRig.setOrbitEnabled(false);
    gui.sceneLooks.bottle = state;
    folder.addBinding(state, 'liquidColor', { label: 'Liquid' });
    folder.addBinding(state, 'glassColor', { label: 'Glass' });
    folder.addBinding(state, 'capColor', { label: 'Cap' });
    folder.addBinding(state, 'bubbles', { label: 'Bubbles', min: 0, max: 3, step: 0.01 });
    folder.addBinding(state, 'foam', { label: 'Foam', min: 0, max: 2, step: 0.01 });
    folder.addBinding(state, 'condensation', { label: 'Condensation', min: 0, max: 1, step: 0.01 });
    folder.addBinding(state, 'label', { label: 'Label' });
    const options = Object.fromEntries(QUALITY_NAMES.map((name) => [name, name]));
    folder
      .addBinding({ quality: QUALITY_NAME }, 'quality', { label: 'Quality', options })
      .on('change', (event) => switchQuality(event.value));
  }

  dispose(): void {
    this.selection++;
    this.cancelFill?.();
    const { scene, prePasses } = this.backend;
    this.controls?.remove();
    this.pointer?.dispose();
    this.phone.stop();
    this.sound.dispose();
    this.physics.onKnock = null;
    prePasses.length = 0;
    scene.backgroundNode = null;
    scene.remove(this.bottle, this.floor);
    this.disposer.dispose();
    disposeNoise();
    disposeShape();
  }
}
