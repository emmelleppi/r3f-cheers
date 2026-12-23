import {
  clamp,
  cos,
  Fn,
  float,
  If,
  instancedArray,
  localId,
  luminance,
  max,
  packHalf2x16,
  passTexture,
  sin,
  smoothstep,
  texture,
  textureStore,
  uint,
  unpackHalf2x16,
  uvec2,
  vec2,
  vec3,
  vec4,
  workgroupArray,
  workgroupBarrier,
  workgroupId,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

const FFT_SIZE = 512;
const HALF_SIZE = FFT_SIZE / 2;
const LOG2_N = 9;
const PAD = 64;
const INNER_SIZE = FFT_SIZE - PAD * 2; // 384x384 active viewport inside 512x512 zero-padded grid
/** Samples per side of a grid cell, about 7x4 pixels at 2560x1440. Each bilinear sample covers two pixels. */
const PREFILTER_TAPS = 4;
const TOTAL_CELLS = FFT_SIZE * FFT_SIZE;
const INV_N = 1.0 / FFT_SIZE;

// Typed shims for `@types/three` r187 workgroupArray & packHalf2x16/unpackHalf2x16 helpers
interface WorkgroupArrayHandle<T extends 'vec4' | 'vec2'> {
  element(index: THREE.Node<'uint'>): THREE.Node<T>;
}

const createWorkgroupArray = <T extends 'vec4' | 'vec2'>(
  type: T,
  size: number
): WorkgroupArrayHandle<T> => workgroupArray(type, size) as unknown as WorkgroupArrayHandle<T>;

const packH2 = (v: THREE.Node<'vec2'>): THREE.Node<'uint'> =>
  packHalf2x16(v) as unknown as THREE.Node<'uint'>;

const unpackH2 = (u: THREE.Node<'uint'>): THREE.Node<'vec2'> =>
  unpackHalf2x16(u) as unknown as THREE.Node<'vec2'>;

const packHalfPairCPU = (a: number, b: number): number =>
  (THREE.DataUtils.toHalfFloat(Math.max(-65000, Math.min(65000, a))) & 0xffff) |
  ((THREE.DataUtils.toHalfFloat(Math.max(-65000, Math.min(65000, b))) & 0xffff) << 16);

const packFreqRG = (v: THREE.Node<'vec4'>): THREE.Node<'uvec2'> =>
  uvec2(
    packH2(clamp(v.xy, vec2(-60000.0), vec2(60000.0))),
    packH2(clamp(v.zw, vec2(-60000.0), vec2(60000.0)))
  );

const unpackFreqRG = (p: THREE.Node<'uvec2'>): THREE.Node<'vec4'> => vec4(unpackH2(p.x), unpackH2(p.y));

const packFreqB = (v: THREE.Node<'vec2'>): THREE.Node<'uint'> =>
  packH2(clamp(v, vec2(-60000.0), vec2(60000.0)));

const unpackFreqB = (p: THREE.Node<'uint'>): THREE.Node<'vec2'> => unpackH2(p);

const bitRev9 = Fn(([x]: [THREE.Node<'uint'>]) => {
  const v = x.toVar();
  v.assign(
    v
      .bitAnd(uint(0x5555))
      .shiftLeft(uint(1))
      .bitOr(v.shiftRight(uint(1)).bitAnd(uint(0x5555)))
  );
  v.assign(
    v
      .bitAnd(uint(0x3333))
      .shiftLeft(uint(2))
      .bitOr(v.shiftRight(uint(2)).bitAnd(uint(0x3333)))
  );
  v.assign(
    v
      .bitAnd(uint(0x0f0f))
      .shiftLeft(uint(4))
      .bitOr(v.shiftRight(uint(4)).bitAnd(uint(0x0f0f)))
  );
  v.assign(
    v
      .bitAnd(uint(0x00ff))
      .shiftLeft(uint(8))
      .bitOr(v.shiftRight(uint(8)).bitAnd(uint(0x00ff)))
  );
  return v.shiftRight(uint(7));
}).setLayout({
  name: 'postFftBitRev9',
  type: 'uint',
  inputs: [{ name: 'x', type: 'uint' }],
});

function emitRadix2Stages(
  sRG: WorkgroupArrayHandle<'vec4'>,
  sB: WorkgroupArrayHandle<'vec2'>,
  tid: THREE.Node<'uint'>,
  dirSign: number
): void {
  for (let s = 0; s < LOG2_N; s++) {
    const half = 1 << s;
    const halfU = uint(half);
    const block = tid.shiftRight(uint(s));
    const j = tid.bitAnd(uint(half - 1));
    const i0 = block
      .shiftLeft(uint(s + 1))
      .add(j)
      .toVar();
    const i1 = i0.add(halfU).toVar();

    const angle = j.toFloat().mul((dirSign * Math.PI) / half);
    const wr = cos(angle).toVar();
    const wi = sin(angle).toVar();

    const aRG = sRG.element(i0).toVar();
    const bRG = sRG.element(i1).toVar();
    const aB = sB.element(i0).toVar();
    const bB = sB.element(i1).toVar();

    const tRre = wr.mul(bRG.x).sub(wi.mul(bRG.y));
    const tRim = wr.mul(bRG.y).add(wi.mul(bRG.x));
    const tGre = wr.mul(bRG.z).sub(wi.mul(bRG.w));
    const tGim = wr.mul(bRG.w).add(wi.mul(bRG.z));
    const tBre = wr.mul(bB.x).sub(wi.mul(bB.y));
    const tBim = wr.mul(bB.y).add(wi.mul(bB.x));

    sRG.element(i0).assign(vec4(aRG.x.add(tRre), aRG.y.add(tRim), aRG.z.add(tGre), aRG.w.add(tGim)));
    sRG.element(i1).assign(vec4(aRG.x.sub(tRre), aRG.y.sub(tRim), aRG.z.sub(tGre), aRG.w.sub(tGim)));
    sB.element(i0).assign(vec2(aB.x.add(tBre), aB.y.add(tBim)));
    sB.element(i1).assign(vec2(aB.x.sub(tBre), aB.y.sub(tBim)));

    workgroupBarrier();
  }
}

export interface FftBloomUniforms {
  threshold: THREE.UniformNode<'float', number>;
  radius: THREE.UniformNode<'float', number>;
}

const _fftSizeScratch = new THREE.Vector2();

/**
 * 100% Custom 512x512 2D Optical Convolution FFT Bloom in 12 KB workgroup SRAM (3 compute dispatches):
 * - Exploits real-even PSF symmetry (Im(K) == 0) + f16 spectrum packing (-72% VRAM)
 * - Optical PSF combines Airy core + inverse-power halo + 6-blade diffraction starburst + anamorphic streak
 * - Active screen maps to centered 384x384 inside 512x512 (64 px zero border -> zero edge wraparound)
 */
export class CustomFftBloomNode extends THREE.Node {
  static readonly UV_SCALE = INNER_SIZE / FFT_SIZE;
  static readonly UV_OFFSET = PAD / FFT_SIZE;

  readonly outputTexture: THREE.StorageTexture;
  readonly uThreshold: THREE.UniformNode<'float', number>;
  readonly uRadius: THREE.UniformNode<'float', number>;

  private readonly isNeeded: () => boolean;
  private readonly inputNode: THREE.Node<'vec4'>;
  private readonly outputTexNode: THREE.TextureNode;
  private readonly kernelRealPacked: THREE.StorageBufferNode<'uvec2'>;
  private readonly freqRG: THREE.StorageBufferNode<'uvec2'>;
  private readonly freqB: THREE.StorageBufferNode<'uint'>;

  private kernelRowCompute: THREE.ComputeNode | null = null;
  private kernelColCompute: THREE.ComputeNode | null = null;
  private rowForwardCompute: THREE.ComputeNode | null = null;
  private colConvInvCompute: THREE.ComputeNode | null = null;
  private rowInverseCompute: THREE.ComputeNode | null = null;
  private kernelReady = false;
  private lastAspect = 1;
  private lastRadius = -1;
  private pipelinesBuilt = false;

  /** `isNeeded` skips the convolution on frames that use neither the bloom nor the flare. */
  constructor(inputNode: THREE.Node<'vec4'>, u: FftBloomUniforms, isNeeded: () => boolean) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.inputNode = inputNode;
    this.isNeeded = isNeeded;
    this.uThreshold = u.threshold;
    this.uRadius = u.radius;

    this.outputTexture = new THREE.StorageTexture(FFT_SIZE, FFT_SIZE);
    this.outputTexture.type = THREE.HalfFloatType;
    this.outputTexture.format = THREE.RGBAFormat;
    this.outputTexture.minFilter = THREE.LinearFilter;
    this.outputTexture.magFilter = THREE.LinearFilter;
    this.outputTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.outputTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.outputTexture.generateMipmaps = false;
    this.outputTexture.name = 'Post.FftBloom';

    this.outputTexNode = passTexture(this as unknown as THREE.PassNode, this.outputTexture);

    // 5.24 MB total (f16 packed spectra + real-even optical kernel)
    this.kernelRealPacked = instancedArray(new Uint32Array(TOTAL_CELLS * 2), 'uvec2');
    this.freqRG = instancedArray(new Uint32Array(TOTAL_CELLS * 2), 'uvec2');
    this.freqB = instancedArray(new Uint32Array(TOTAL_CELLS), 'uint');
  }

  getTextureNode(): THREE.TextureNode {
    return this.outputTexNode;
  }

  private uploadOpticalPsf(aspect: number, radiusScale: number): void {
    const arr = this.kernelRealPacked.value.array as Uint32Array;
    const scale = Math.max(0.25, radiusScale * 1.4);
    const invA = 1 / Math.max(0.4, Math.min(2.6, aspect));
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    const tmpR = new Float32Array(TOTAL_CELLS);
    const tmpG = new Float32Array(TOTAL_CELLS);
    const tmpB = new Float32Array(TOTAL_CELLS);

    for (let y = 0; y < FFT_SIZE; y++) {
      const dy = y > HALF_SIZE ? y - FFT_SIZE : y;
      for (let x = 0; x < FFT_SIZE; x++) {
        const dx = x > HALF_SIZE ? x - FFT_SIZE : x;
        const ax = dx * invA;
        const r = Math.hypot(ax, dy) / (18 * scale);

        const core = Math.exp(-r * r * 14.0);
        const halo = 0.24 / (1.0 + r * r * 1.9) ** 1.45;
        const angle = Math.atan2(dy, ax);
        const spike = Math.abs(Math.cos(angle * 3.0)) ** 22.0 * (0.28 / (1.0 + r * 3.2));
        const streak = Math.exp(-dy * dy * 0.28) * (0.12 / (1.0 + Math.abs(dx) / (42 * scale)));

        const idx = y * FFT_SIZE + x;
        const vr = core + halo * 1.04 + spike * 1.08 + streak * 0.85;
        const vg = core + halo * 1.0 + spike * 1.0 + streak * 1.0;
        const vb = core + halo * 0.96 + spike * 0.94 + streak * 1.15;

        tmpR[idx] = vr;
        tmpG[idx] = vg;
        tmpB[idx] = vb;
        sumR += vr;
        sumG += vg;
        sumB += vb;
      }
    }

    const invR = 1 / Math.max(sumR, 1e-6);
    const invG = 1 / Math.max(sumG, 1e-6);
    const invB = 1 / Math.max(sumB, 1e-6);

    for (let i = 0; i < TOTAL_CELLS; i++) {
      arr[i * 2] = packHalfPairCPU(tmpR[i]! * invR, tmpG[i]! * invG);
      arr[i * 2 + 1] = packHalfPairCPU(tmpB[i]! * invB, 0);
    }

    this.kernelRealPacked.value.needsUpdate = true;
    this.kernelReady = false;
  }

  private buildComputePipelines(srcTex: THREE.Texture): void {
    const kBuf = this.kernelRealPacked;
    const fRG = this.freqRG;
    const fB = this.freqB;
    const outTex = this.outputTexture;
    const uThreshold = this.uThreshold;

    // Kernel forward FFT (lazy — runs only when aspect/radius changes)
    this.kernelRowCompute = Fn(() => {
      const sRG = createWorkgroupArray('vec4', FFT_SIZE);
      const sB = createWorkgroupArray('vec2', FFT_SIZE);
      const tid = localId.x;
      const row = workgroupId.x;
      const rowOff = row.mul(uint(FFT_SIZE));

      const loadK = (idx: THREE.Node<'uint'>) => {
        const rev = bitRev9(idx);
        const pk = kBuf.element(rowOff.add(rev));
        const rg = unpackH2(pk.x);
        const b0 = unpackH2(pk.y);
        sRG.element(idx).assign(vec4(rg.x, 0.0, rg.y, 0.0));
        sB.element(idx).assign(vec2(b0.x, 0.0));
      };

      loadK(tid);
      loadK(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, -1.0);

      const i0 = rowOff.add(tid);
      const i1 = rowOff.add(tid.add(uint(HALF_SIZE)));
      fRG.element(i0).assign(packFreqRG(sRG.element(tid)));
      fB.element(i0).assign(packFreqB(sB.element(tid)));
      fRG.element(i1).assign(packFreqRG(sRG.element(tid.add(uint(HALF_SIZE)))));
      fB.element(i1).assign(packFreqB(sB.element(tid.add(uint(HALF_SIZE)))));
    })().compute(FFT_SIZE * HALF_SIZE, [HALF_SIZE, 1, 1]);

    this.kernelColCompute = Fn(() => {
      const sRG = createWorkgroupArray('vec4', FFT_SIZE);
      const sB = createWorkgroupArray('vec2', FFT_SIZE);
      const tid = localId.x;
      const col = workgroupId.x;

      const loadC = (idx: THREE.Node<'uint'>) => {
        const rev = bitRev9(idx);
        const gIdx = rev.mul(uint(FFT_SIZE)).add(col);
        sRG.element(idx).assign(unpackFreqRG(fRG.element(gIdx)));
        sB.element(idx).assign(unpackFreqB(fB.element(gIdx)));
      };

      loadC(tid);
      loadC(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, -1.0);

      const storeReal = (idx: THREE.Node<'uint'>) => {
        const gIdx = idx.mul(uint(FFT_SIZE)).add(col);
        const rg = sRG.element(idx);
        const b = sB.element(idx);
        kBuf
          .element(gIdx)
          .assign(
            uvec2(
              packH2(clamp(vec2(rg.x, rg.z), vec2(-60000.0), vec2(60000.0))),
              packH2(clamp(vec2(b.x, 0.0), vec2(-60000.0), vec2(60000.0)))
            )
          );
      };

      storeReal(tid);
      storeReal(tid.add(uint(HALF_SIZE)));
    })().compute(FFT_SIZE * HALF_SIZE, [HALF_SIZE, 1, 1]);

    // Pass 1: High-pass + zero-pad + horizontal forward FFT
    this.rowForwardCompute = Fn(() => {
      const sRG = createWorkgroupArray('vec4', FFT_SIZE);
      const sB = createWorkgroupArray('vec2', FFT_SIZE);
      const tid = localId.x;
      const row = workgroupId.x;
      const rowOff = row.mul(uint(FFT_SIZE));
      const inY = row.greaterThanEqual(uint(PAD)).and(row.lessThan(uint(FFT_SIZE - PAD)));

      const sampleHighPass = (xIdx: THREE.Node<'uint'>) => {
        const rev = bitRev9(xIdx);
        const out = vec3(0.0).toVar();
        const inside = inY.and(rev.greaterThanEqual(uint(PAD))).and(rev.lessThan(uint(FFT_SIZE - PAD)));
        If(inside, () => {
          // A cell covers several source pixels: with one sample, small highlights vanish and pop as they move.
          // The weak Karis weight calms fireflies without dimming evenly bright areas.
          const knee = uThreshold.mul(0.5);
          const sum = vec3(0.0).toVar();
          const total = float(0.0).toVar();
          for (let i = 0; i < PREFILTER_TAPS ** 2; i++) {
            const at = vec2(rev.sub(uint(PAD)).toFloat(), row.sub(uint(PAD)).toFloat())
              .add(
                vec2(
                  ((i % PREFILTER_TAPS) + 0.5) / PREFILTER_TAPS,
                  (Math.floor(i / PREFILTER_TAPS) + 0.5) / PREFILTER_TAPS
                )
              )
              .div(float(INNER_SIZE));
            const c = max(texture(srcTex, at, float(0.0)).rgb, vec3(0.0)).toVar();
            const luma = luminance(c).toVar();
            const bright = smoothstep(max(uThreshold.sub(knee), float(0.0)), uThreshold.add(knee), luma);
            const weight = float(1.0).div(luma.mul(0.1).add(1.0)).toVar();
            sum.addAssign(c.mul(bright).mul(weight));
            total.addAssign(weight);
          }
          out.assign(sum.div(total));
        });
        sRG.element(xIdx).assign(vec4(out.r, 0.0, out.g, 0.0));
        sB.element(xIdx).assign(vec2(out.b, 0.0));
      };

      sampleHighPass(tid);
      sampleHighPass(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, -1.0);

      const i0 = rowOff.add(tid);
      const i1 = rowOff.add(tid.add(uint(HALF_SIZE)));
      fRG.element(i0).assign(packFreqRG(sRG.element(tid)));
      fB.element(i0).assign(packFreqB(sB.element(tid)));
      fRG.element(i1).assign(packFreqRG(sRG.element(tid.add(uint(HALF_SIZE)))));
      fB.element(i1).assign(packFreqB(sB.element(tid.add(uint(HALF_SIZE)))));
    })().compute(FFT_SIZE * HALF_SIZE, [HALF_SIZE, 1, 1]);

    // Pass 2: Vertical forward FFT -> real-kernel multiply -> vertical inverse FFT (all in SRAM!)
    this.colConvInvCompute = Fn(() => {
      const sRG = createWorkgroupArray('vec4', FFT_SIZE);
      const sB = createWorkgroupArray('vec2', FFT_SIZE);
      const tid = localId.x;
      const col = workgroupId.x;

      const loadC = (idx: THREE.Node<'uint'>) => {
        const rev = bitRev9(idx);
        const gIdx = rev.mul(uint(FFT_SIZE)).add(col);
        sRG.element(idx).assign(unpackFreqRG(fRG.element(gIdx)));
        sB.element(idx).assign(unpackFreqB(fB.element(gIdx)));
      };

      loadC(tid);
      loadC(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, -1.0);

      const mulK = (idx: THREE.Node<'uint'>) => {
        const gIdx = idx.mul(uint(FFT_SIZE)).add(col);
        const pk = kBuf.element(gIdx);
        const kRG = unpackH2(pk.x);
        const kB = unpackH2(pk.y).x;
        const rg = sRG.element(idx);
        const b = sB.element(idx);
        sRG
          .element(idx)
          .assign(vec4(rg.x.mul(kRG.x), rg.y.mul(kRG.x), rg.z.mul(kRG.y), rg.w.mul(kRG.y)).mul(INV_N));
        sB.element(idx).assign(b.mul(kB).mul(INV_N));
      };

      mulK(tid);
      mulK(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      const rev0 = bitRev9(tid);
      const rev1 = bitRev9(tid.add(uint(HALF_SIZE)));
      const a0RG = sRG.element(rev0).toVar();
      const a0B = sB.element(rev0).toVar();
      const a1RG = sRG.element(rev1).toVar();
      const a1B = sB.element(rev1).toVar();
      workgroupBarrier();
      sRG.element(tid).assign(a0RG);
      sB.element(tid).assign(a0B);
      sRG.element(tid.add(uint(HALF_SIZE))).assign(a1RG);
      sB.element(tid.add(uint(HALF_SIZE))).assign(a1B);
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, +1.0);

      const g0 = tid.mul(uint(FFT_SIZE)).add(col);
      const g1 = tid.add(uint(HALF_SIZE)).mul(uint(FFT_SIZE)).add(col);
      fRG.element(g0).assign(packFreqRG(sRG.element(tid)));
      fB.element(g0).assign(packFreqB(sB.element(tid)));
      fRG.element(g1).assign(packFreqRG(sRG.element(tid.add(uint(HALF_SIZE)))));
      fB.element(g1).assign(packFreqB(sB.element(tid.add(uint(HALF_SIZE)))));
    })().compute(FFT_SIZE * HALF_SIZE, [HALF_SIZE, 1, 1]);

    // Pass 3: Horizontal inverse FFT + remaining 1/N scale -> StorageTexture
    this.rowInverseCompute = Fn(() => {
      const sRG = createWorkgroupArray('vec4', FFT_SIZE);
      const sB = createWorkgroupArray('vec2', FFT_SIZE);
      const tid = localId.x;
      const row = workgroupId.x;
      const rowOff = row.mul(uint(FFT_SIZE));

      const loadR = (idx: THREE.Node<'uint'>) => {
        const rev = bitRev9(idx);
        const gIdx = rowOff.add(rev);
        sRG.element(idx).assign(unpackFreqRG(fRG.element(gIdx)));
        sB.element(idx).assign(unpackFreqB(fB.element(gIdx)));
      };

      loadR(tid);
      loadR(tid.add(uint(HALF_SIZE)));
      workgroupBarrier();

      emitRadix2Stages(sRG, sB, tid, +1.0);

      const storeOut = (xIdx: THREE.Node<'uint'>) => {
        const rg = sRG.element(xIdx);
        const b = sB.element(xIdx);
        const colOut = max(vec3(rg.x, rg.z, b.x), vec3(0.0)).mul(float(INV_N));
        textureStore(outTex, uvec2(xIdx, row), vec4(colOut, 1.0)).toWriteOnly();
      };

      storeOut(tid);
      storeOut(tid.add(uint(HALF_SIZE)));
    })().compute(FFT_SIZE * HALF_SIZE, [HALF_SIZE, 1, 1]);

    this.pipelinesBuilt = true;
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    this.inputNode.build(builder);
    const texNode = this.inputNode as unknown as { value?: THREE.Texture };
    if (texNode.value && !this.pipelinesBuilt) {
      this.buildComputePipelines(texNode.value);
    }
    return this.outputTexNode;
  }

  override updateBefore(frame: THREE.NodeFrame): boolean | undefined {
    const renderer = frame.renderer as THREE.WebGPURenderer | null;
    if (!renderer || !this.pipelinesBuilt) return undefined;

    const size = renderer.getDrawingBufferSize(_fftSizeScratch);
    const aspect = size.y > 0 ? size.x / size.y : 1;
    const radius = this.uRadius.value;

    if (
      !this.kernelReady ||
      Math.abs(aspect - this.lastAspect) > 0.02 ||
      Math.abs(radius - this.lastRadius) > 0.02
    ) {
      this.lastAspect = aspect;
      this.lastRadius = radius;
      this.uploadOpticalPsf(aspect, radius);
      if (this.kernelRowCompute && this.kernelColCompute) {
        renderer.compute([this.kernelRowCompute, this.kernelColCompute]);
        this.kernelReady = true;
      }
    }

    if (this.isNeeded() && this.rowForwardCompute && this.colConvInvCompute && this.rowInverseCompute) {
      renderer.compute([this.rowForwardCompute, this.colConvInvCompute, this.rowInverseCompute]);
    }
    return undefined;
  }

  override dispose(): void {
    this.kernelRowCompute?.dispose();
    this.kernelColCompute?.dispose();
    this.rowForwardCompute?.dispose();
    this.colConvInvCompute?.dispose();
    this.rowInverseCompute?.dispose();
    this.kernelRealPacked.value.dispose();
    this.freqRG.value.dispose();
    this.freqB.value.dispose();
    this.outputTexture.dispose();
    super.dispose();
  }
}
