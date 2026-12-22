import {
  clamp,
  dot,
  Fn,
  float,
  floor,
  If,
  int,
  ivec2,
  length,
  max,
  mix,
  OnAfterRenderPipeline,
  OnBeforeRenderPipeline,
  passTexture,
  sqrt,
  texture,
  textureLoad,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

const _size = new THREE.Vector2();

const HALTON_8: ReadonlyArray<readonly [number, number]> = [
  [0.5, 0.33333333],
  [0.25, 0.66666667],
  [0.75, 0.11111111],
  [0.125, 0.44444444],
  [0.625, 0.77777778],
  [0.375, 0.22222222],
  [0.875, 0.55555556],
  [0.0625, 0.88888889],
];

const rgbToYCoCg = (c: THREE.Node<'vec3'>) =>
  vec3(
    c.r.mul(0.25).add(c.g.mul(0.5)).add(c.b.mul(0.25)),
    c.r.mul(0.5).sub(c.b.mul(0.5)),
    c.g.mul(0.5).sub(c.r.mul(0.25)).sub(c.b.mul(0.25))
  );

const yCoCgToRgb = (y: THREE.Node<'vec3'>) =>
  clamp(vec3(y.x.add(y.y).sub(y.z), y.x.add(y.z), y.x.sub(y.y).sub(y.z)), vec3(0.0), vec3(1.0));

/**
 * 100% Custom Zero-Copy Ping-Pong TRAA Node (replaces Three.js stock TRAANode):
 * - ZERO copyTextureToTexture per frame, ZERO copied history depth buffer
 * - 8-sample Halton(2, 3) sub-pixel camera jitter via OnBeforeRenderPipeline / OnAfterRenderPipeline
 * - 5-tap cross closest-depth velocity dilation (0 mat4)
 * - 5-tap YCoCg variance clipping + luma anti-flicker + velocity reactivity
 */
export class CustomTraaNode extends THREE.Node {
  private readonly beautyNode: THREE.Node<'vec4'> & { renderTarget?: THREE.RenderTarget };
  private readonly depthNode: THREE.TextureNode;
  private readonly velocityNode: THREE.TextureNode;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly targets: [THREE.RenderTarget, THREE.RenderTarget];
  private readonly historyTexNode: THREE.TextureNode;
  private readonly outputTexNode: THREE.TextureNode;
  private readonly resolveMaterial: THREE.NodeMaterial;
  private readonly quadMesh: THREE.QuadMesh;

  private readonly unjitteredProjection = new THREE.Matrix4();
  private readonly uReset = uniform(1.0);
  private readonly uTexSize = uniform(new THREE.Vector2(1280, 720));

  private jitterIndex = 0;
  private readIdx = 0;
  private needsRestart = true;

  constructor(
    beautyNode: THREE.Node<'vec4'> & { renderTarget?: THREE.RenderTarget },
    depthNode: THREE.TextureNode,
    velocityNode: THREE.TextureNode,
    camera: THREE.PerspectiveCamera
  ) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.beautyNode = beautyNode;
    this.depthNode = depthNode;
    this.velocityNode = velocityNode;
    this.camera = camera;

    const rtOpts = {
      depthBuffer: false,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };
    this.targets = [new THREE.RenderTarget(1, 1, rtOpts), new THREE.RenderTarget(1, 1, rtOpts)];
    this.targets[0].texture.name = 'Post.TRAA.ping';
    this.targets[1].texture.name = 'Post.TRAA.pong';

    this.historyTexNode = texture(this.targets[0].texture);
    this.outputTexNode = passTexture(this as unknown as THREE.PassNode, this.targets[1].texture);
    this.resolveMaterial = new THREE.NodeMaterial();
    this.resolveMaterial.name = 'Post.TRAA.resolve';
    this.quadMesh = new THREE.QuadMesh(this.resolveMaterial);
  }

  getTextureNode(): THREE.TextureNode {
    return this.outputTexNode;
  }

  resetHistory(): void {
    this.needsRestart = true;
    this.jitterIndex = 0;
  }

  private setViewOffset(width: number, height: number): void {
    this.camera.updateProjectionMatrix();
    // Motion vectors must exclude the jitter, or the history is reprojected off by a sub-pixel every frame.
    this.unjitteredProjection.copy(this.camera.projectionMatrix);
    velocity.setProjectionMatrix(this.unjitteredProjection);
    const j = HALTON_8[this.jitterIndex]!;
    this.camera.setViewOffset(width, height, j[0] - 0.5, j[1] - 0.5, width, height);
  }

  private clearViewOffset(): void {
    this.camera.clearViewOffset();
    velocity.setProjectionMatrix(null);
    this.jitterIndex = (this.jitterIndex + 1) & 7;
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    this.depthNode.build(builder);
    this.velocityNode.build(builder);
    this.beautyNode.build(builder);

    const ctxState = (builder.context as { renderPipelineState?: { viewOffsetOwner?: unknown } })
      .renderPipelineState;
    if (ctxState && !ctxState.viewOffsetOwner) {
      ctxState.viewOffsetOwner = this;
      OnBeforeRenderPipeline(() => {
        const size = builder.renderer.getDrawingBufferSize(_size);
        this.setViewOffset(size.width, size.height);
      });
      OnAfterRenderPipeline(() => {
        this.clearViewOffset();
      });
    }

    const beautyTexObj = this.beautyNode.renderTarget!.texture;
    const depthTexObj = this.depthNode.value;
    const velTexObj = this.velocityNode.value;
    const histNode = this.historyTexNode;
    const uReset = this.uReset;
    const uTexSize = this.uTexSize;

    this.resolveMaterial.fragmentNode = Fn(() => {
      const uv0 = uv();
      const maxXf = uTexSize.x.sub(1.0).max(0.0).toVar();
      const maxYf = uTexSize.y.sub(1.0).max(0.0).toVar();
      const pxXf = clamp(uv0.x.mul(uTexSize.x), float(0.0), maxXf).toVar();
      const pxYf = clamp(uv0.y.mul(uTexSize.y), float(0.0), maxYf).toVar();
      const px = ivec2(pxXf.toInt(), pxYf.toInt()).toVar();

      const pxL = ivec2(pxXf.sub(1.0).max(0.0).toInt(), pxYf.toInt());
      const pxR = ivec2(pxXf.add(1.0).min(maxXf).toInt(), pxYf.toInt());
      const pxD = ivec2(pxXf.toInt(), pxYf.sub(1.0).max(0.0).toInt());
      const pxU = ivec2(pxXf.toInt(), pxYf.add(1.0).min(maxYf).toInt());

      // 1. 5-tap cross closest-depth velocity dilation
      const dC = textureLoad(depthTexObj, px, int(0)).r;
      const dL = textureLoad(depthTexObj, pxL, int(0)).r;
      const dR = textureLoad(depthTexObj, pxR, int(0)).r;
      const dD = textureLoad(depthTexObj, pxD, int(0)).r;
      const dU = textureLoad(depthTexObj, pxU, int(0)).r;

      const bestD = dC.toVar();
      const bestPx = px.toVar();
      If(dL.lessThan(bestD), () => {
        bestD.assign(dL);
        bestPx.assign(pxL);
      });
      If(dR.lessThan(bestD), () => {
        bestD.assign(dR);
        bestPx.assign(pxR);
      });
      If(dD.lessThan(bestD), () => {
        bestD.assign(dD);
        bestPx.assign(pxD);
      });
      If(dU.lessThan(bestD), () => {
        bestD.assign(dU);
        bestPx.assign(pxU);
      });

      const velSample = textureLoad(velTexObj, bestPx, int(0));
      const velNdc = velSample.xy;
      const offsetUV = velNdc.mul(vec2(0.5, -0.5));
      const histUv = uv0.sub(offsetUV).toVar();

      // 2. 5-tap cross neighborhood in YCoCg space
      const cC = textureLoad(beautyTexObj, px, int(0)).rgb;
      const cL = textureLoad(beautyTexObj, pxL, int(0)).rgb;
      const cR = textureLoad(beautyTexObj, pxR, int(0)).rgb;
      const cD = textureLoad(beautyTexObj, pxD, int(0)).rgb;
      const cU = textureLoad(beautyTexObj, pxU, int(0)).rgb;

      const yC = rgbToYCoCg(cC);
      const yL = rgbToYCoCg(cL);
      const yR = rgbToYCoCg(cR);
      const yD = rgbToYCoCg(cD);
      const yU = rgbToYCoCg(cU);

      const m1 = yC.add(yL).add(yR).add(yD).add(yU).mul(0.2);
      const m2 = yC.mul(yC).add(yL.mul(yL)).add(yR.mul(yR)).add(yD.mul(yD)).add(yU.mul(yU)).mul(0.2);
      const sigma = sqrt(max(m2.sub(m1.mul(m1)), vec3(0.0)));

      const speedPx = length(offsetUV.mul(uTexSize));
      const gamma = mix(float(1.15), float(0.65), clamp(speedPx.div(8.0), 0.0, 1.0));
      const minY = m1.sub(sigma.mul(gamma));
      const maxY = m1.add(sigma.mul(gamma));

      const outOfBounds = histUv.x
        .lessThan(0.0)
        .or(histUv.x.greaterThan(1.0))
        .or(histUv.y.lessThan(0.0))
        .or(histUv.y.greaterThan(1.0));

      // Five-tap Catmull-Rom: bilinear history blurs a little more every frame of motion.
      const at = clamp(histUv, 0.0, 1.0).mul(uTexSize).toVar();
      const base = floor(at.sub(0.5)).add(0.5).toVar();
      const f = at.sub(base).toVar();
      const g = f.oneMinus();
      const before = f.mul(g).mul(g).mul(-0.5).toVar();
      const after = f.mul(f).mul(g).mul(-0.5).toVar();
      const inner = vec2(1.0).sub(before).sub(after).toVar();
      const second = f.mul(f.mul(f.mul(-1.5).add(2.0)).add(0.5));
      const middle = base.add(second.div(inner)).div(uTexSize).toVar();
      const first = base.sub(1.0).div(uTexSize).toVar();
      const last = base.add(2.0).div(uTexSize).toVar();
      const sides = histNode
        .sample(vec2(first.x, middle.y))
        .rgb.mul(before.x)
        .add(histNode.sample(vec2(last.x, middle.y)).rgb.mul(after.x));
      const ends = histNode
        .sample(vec2(middle.x, first.y))
        .rgb.mul(before.y)
        .add(histNode.sample(vec2(middle.x, last.y)).rgb.mul(after.y));
      const histRgb = clamp(
        histNode
          .sample(middle)
          .rgb.mul(inner.x.mul(inner.y))
          .add(sides.mul(inner.y))
          .add(ends.mul(inner.x))
          .div(inner.x.add(inner.y).sub(inner.x.mul(inner.y))),
        0.0,
        1.0
      );
      const histY = rgbToYCoCg(histRgb).toVar();
      const histClamped = yCoCgToRgb(histY.max(minY).min(maxY));

      // Luma-weighted anti-flicker temporal blend
      const baseAlpha = mix(float(0.09), float(0.45), clamp(speedPx.div(16.0), 0.0, 1.0));
      const lumaC = dot(cC, vec3(0.2126, 0.7152, 0.0722));
      const lumaH = dot(histClamped, vec3(0.2126, 0.7152, 0.0722));
      const wC = baseAlpha.div(lumaC.mul(0.5).add(1.0));
      const wH = float(1.0).sub(baseAlpha).div(lumaH.mul(0.5).add(1.0));
      const blended = cC
        .mul(wC)
        .add(histClamped.mul(wH))
        .div(max(wC.add(wH), float(1e-5)));

      const outRgb = blended.toVar();
      If(uReset.greaterThan(0.5).or(outOfBounds), () => {
        outRgb.assign(cC);
      });

      return vec4(outRgb, 1.0);
    })();

    return this.outputTexNode;
  }

  override updateBefore(frame: THREE.NodeFrame): boolean | undefined {
    const renderer = frame.renderer as THREE.WebGPURenderer | null;
    if (!renderer) return undefined;

    const size = renderer.getDrawingBufferSize(_size);
    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);

    if (this.targets[0].width !== w || this.targets[0].height !== h) {
      this.targets[0].setSize(w, h);
      this.targets[1].setSize(w, h);
      this.needsRestart = true;
    }

    this.uTexSize.value.set(w, h);
    this.uReset.value = this.needsRestart ? 1.0 : 0.0;

    const writeIdx = 1 - this.readIdx;
    const readRT = this.targets[this.readIdx]!;
    const writeRT = this.targets[writeIdx]!;

    this.historyTexNode.value = readRT.texture;
    this.outputTexNode.value = writeRT.texture;

    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(writeRT);
    this.quadMesh.render(renderer);
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;

    this.readIdx = writeIdx;
    this.needsRestart = false;
    return undefined;
  }

  override dispose(): void {
    this.targets[0].dispose();
    this.targets[1].dispose();
    this.resolveMaterial.dispose();
    super.dispose();
  }
}
