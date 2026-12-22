import * as THREE from 'three/webgpu';
import { positionWorld, screenUV, smoothstep } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { params } from './core/params';
import { createParticleView } from './fluid/debug';
import { LiquidProbe } from './fluid/probe';
import { FluidSolver } from './fluid/solver';
import { enableDragging } from './physics/drag';
import { PhysicsWorld, STEP } from './physics/world';
import { Backdrop } from './scene/backdrop';
import { createStudioEnvironment } from './scene/studio';

const MAX_STEPS = 4;

export class App {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 10, 200);
  readonly bottle = new THREE.Group();
  readonly solver: FluidSolver;
  readonly probe: LiquidProbe;
  /** Frames can be stepped by hand in tests. */
  paused = false;

  private readonly backdrop: Backdrop;
  private readonly cap = new THREE.MeshStandardNodeMaterial({ metalness: 1, roughness: 0.28 });
  private time = 0;
  private last = 0;

  static async create(renderer: THREE.WebGPURenderer): Promise<App> {
    const [image, model, physics] = await Promise.all([
      new THREE.TextureLoader().loadAsync('./bg.jpg'),
      new GLTFLoader().loadAsync('./bottle.glb'),
      PhysicsWorld.create(),
    ]);
    return new App(renderer, image, model.scene, physics);
  }

  private constructor(
    readonly renderer: THREE.WebGPURenderer,
    image: THREE.Texture,
    model: THREE.Group,
    readonly physics: PhysicsWorld,
  ) {
    this.backdrop = new Backdrop(image);
    this.scene.backgroundNode = this.backdrop.color(screenUV);
    this.scene.environment = createStudioEnvironment(renderer);

    const floorMaterial = new THREE.MeshBasicNodeMaterial();
    floorMaterial.colorNode = this.backdrop
      .color(screenUV)
      .mul(smoothstep(1, 6, positionWorld.xz.length()).mul(0.3).add(0.7));
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), floorMaterial));

    const part = (name: string) => (model.getObjectByName(name) as THREE.Mesh).geometry;
    const glass = new THREE.MeshPhysicalNodeMaterial({ transparent: true, opacity: 0.15, roughness: 0.05 });
    const meshes = [
      new THREE.Mesh(part('Glass'), glass),
      new THREE.Mesh(part('Lettering'), glass),
      new THREE.Mesh(part('Cap'), this.cap),
    ];
    this.bottle.add(...meshes);
    this.scene.add(this.bottle);

    this.solver = new FluidSolver(renderer, { level: 12, particlesPerCell: 6, pressureIterations: 18 });
    this.probe = new LiquidProbe(renderer, this.solver);
    this.bottle.add(createParticleView(this.solver));

    enableDragging(renderer.domElement, this.camera, meshes, physics);
  }

  resize(width: number, height: number): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    // Step back on narrow screens so there is always room to throw the bottle around.
    const distance = Math.max(60, 34 / this.camera.aspect);
    this.camera.position.set(0, 12.5, distance);
    this.camera.updateProjectionMatrix();
    this.backdrop.resize(this.camera.aspect);
    this.physics.setHalfWidth(Math.tan(THREE.MathUtils.degToRad(15)) * distance * this.camera.aspect);
  }

  frame(now: number): void {
    if (this.paused) return;
    const delta = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.advance(delta);
    this.render();
  }

  advance(delta: number): void {
    this.time += delta;
    let steps = Math.floor(this.time / STEP);
    this.time -= steps * STEP;
    steps = Math.min(steps, MAX_STEPS);
    for (let i = 0; i < steps; i++) this.step();
    void this.probe.update().then((ready) => {
      if (ready) this.physics.setLiquid(this.probe.volume * 1.01, this.probe.center);
    });
  }

  step(): void {
    this.physics.step();
    this.solver.setMotion(this.physics.motion);
    this.solver.step();
  }

  render(): void {
    this.cap.color.set(params.capColor);
    this.physics.pose(this.bottle, this.time / STEP);
    this.renderer.render(this.scene, this.camera);
  }
}
