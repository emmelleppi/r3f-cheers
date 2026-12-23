import type { AAMode, BloomMode, DebugViewMode, PassMode, ToneMapMode } from '@core/Settings';
import type { PostProfileConfig, ViewportMetrics } from '@core/Types';
import { DEG2RAD } from '@math/math';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import {
  abs,
  clamp,
  float,
  max,
  mrt,
  normalView,
  output,
  pass,
  perspectiveDepthToViewZ,
  rtt,
  texture,
  uniform,
  uv,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { multiBounceAONode, type Vec4Node } from '../tsl/commonNodes';
import { buildCustomPyramidBloom } from './bloom';
import { buildCustomBokehPasses } from './bokeh';
import { CustomFftBloomNode } from './fftBloom';
import { buildCustomFxaaPass } from './fxaa';
import { buildCustomGtaoPass } from './gtao';
import { buildCustomLensFlarePass } from './lensFlare';
import { createFinalMasteringNode, createPreAATonemapNode } from './mastering';
import { CustomTraaNode } from './traa';

const _tintScratch = new THREE.Color();

export interface PostStackFlags {
  aaMode: AAMode;
  bloomMode: BloomMode;
  toneMapMode: ToneMapMode;
  lensFlare: PassMode;
  bokeh: PassMode;
  gtao: PassMode;
  debugView: DebugViewMode;
}

type OptionalPass = 'lensFlare' | 'bokeh' | 'gtao';

/**
 * 100% Custom Dynamic WebGPU/TSL Post-Processing Stack:
 * - Zero stock BloomNode / DepthOfFieldNode / GTAONode / TRAANode
 * - Dynamic graph compilation: disabled passes allocate 0 render targets & compile 0 shader code
 * - Dynamic MRT: allocates `normal` (RGBA8Unorm) only if GTAO/normal-debug is on, `velocity` (RG16F) only if TRAA/velocity-debug is on
 * - Supports Custom Jimenez 13-tap Karis Bloom, 512^2 SRAM 2D Optical FFT Bloom, 0.25x Lens Flare,
 *   2-Pass CoC-Gated Bokeh, 0-Mat4 R8Unorm GTAO + Jimenez Multi-Bounce, Custom Zero-Copy Ping-Pong TRAA,
 *   SMAA 1x, Custom FXAA Lottes, AgX/ACES/Neutral tonemap, CAS-lite sharpening, CA, PCG32 grain,
 *   final TPDF IGN dither, and live `debugView` buffer inspector.
 */
export class PostStack {
  readonly flags: PostStackFlags = {
    aaMode: 'smaa',
    bloomMode: 'pyramid',
    toneMapMode: 'agx',
    lensFlare: 'auto',
    bokeh: 'auto',
    gtao: 'auto',
    debugView: 'final',
  };

  // Shared reactive uniforms (updated in-place per frame, zero shader recompiles)
  readonly uAspect = uniform(1.0);
  readonly uInvRes = uniform(new THREE.Vector2(1 / 1280, 1 / 720));
  readonly uCamNear = uniform(0.1);
  readonly uCamFar = uniform(150.0);
  readonly uTanHalfFovX = uniform(0.5);
  readonly uTanHalfFovY = uniform(0.4);
  readonly uDitherSeed = uniform(0.0);

  readonly uExposure = uniform(1.0);
  readonly uBloomStrength = uniform(0.35);
  readonly uBloomRadius = uniform(0.55);
  readonly uBloomThreshold = uniform(0.85);

  readonly uFlareIntensity = uniform(0.0);
  readonly uFlareThreshold = uniform(0.85);
  readonly uFlareGhosts = uniform(0.8);
  readonly uFlareHalo = uniform(0.65);
  readonly uFlareChromatic = uniform(0.014);

  readonly uBokehFocusDistance = uniform(6.0);
  readonly uBokehAperture = uniform(0.0);
  readonly uBokehMaxBlur = uniform(1.0);

  readonly uGtaoIntensity = uniform(0.0);
  readonly uGtaoRadius = uniform(0.5);

  readonly uSharpenStrength = uniform(0.0);
  readonly uChromaticAberration = uniform(0.0);
  readonly uFilmGrainStrength = uniform(0.0);
  readonly uVignetteStrength = uniform(0.28);
  readonly uVignetteSmoothness = uniform(0.55);
  readonly uSaturation = uniform(1.05);
  readonly uContrast = uniform(1.02);
  readonly uBrightness = uniform(0.0);
  readonly uTintColor = uniform(new THREE.Color(0x0b1630));
  readonly uTintStrength = uniform(0.08);
  readonly uDitherStrength = uniform(1.0);

  private readonly renderer: THREE.WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isWebGPU: boolean;
  private readonly useRg11b10: boolean;

  private renderPipeline: THREE.RenderPipeline | null = null;
  private traaNode: CustomTraaNode | null = null;
  private graphDisposables: Array<{ dispose(): void }> = [];
  private currentGraphKey = '';
  /** `auto` passes raised by the profile. They stay on, so scrolling back and forth never rebuilds the graph. */
  private readonly raised: Record<OptionalPass, boolean> = {
    lensFlare: false,
    bokeh: false,
    gtao: false,
  };

  constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    isWebGPU: boolean,
    initialFlags?: Partial<PostStackFlags>
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.isWebGPU = isWebGPU;
    this.useRg11b10 = isWebGPU && renderer.hasFeature('rg11b10ufloat-renderable');

    if (initialFlags) {
      Object.assign(this.flags, initialFlags);
    }

    this.ensureGraph();
  }

  private isOn(pass: OptionalPass): boolean {
    const mode = this.flags[pass];
    return mode === 'on' || (mode === 'auto' && this.raised[pass]);
  }

  private getGraphKey(): string {
    const f = this.flags;
    // Automatically fall back from FFT compute bloom to Jimenez pyramid on WebGL2 fallback
    const effectiveBloom: BloomMode = f.bloomMode === 'fft' && !this.isWebGPU ? 'pyramid' : f.bloomMode;
    return [
      f.aaMode,
      effectiveBloom,
      f.toneMapMode,
      this.isOn('lensFlare'),
      this.isOn('bokeh'),
      this.isOn('gtao'),
      f.debugView,
    ].join('|');
  }

  setFlags(next: Partial<PostStackFlags>): void {
    Object.assign(this.flags, next);
    // The next frame decides again for the passes set to `auto`.
    if (next.lensFlare) this.raised.lensFlare = false;
    if (next.bokeh) this.raised.bokeh = false;
    if (next.gtao) this.raised.gtao = false;
    this.ensureGraph();
  }

  resize(viewport: ViewportMetrics): void {
    this.uAspect.value = viewport.aspect;
    this.uInvRes.value.set(
      1 / Math.max(1, viewport.renderWidth),
      1 / Math.max(1, viewport.renderHeight)
    );
    this.syncCameraUniforms();
  }

  syncCameraUniforms(): void {
    this.uCamNear.value = this.camera.near;
    this.uCamFar.value = this.camera.far;
    const tanY = Math.tan(this.camera.fov * 0.5 * DEG2RAD);
    this.uTanHalfFovY.value = tanY;
    this.uTanHalfFovX.value = tanY * this.camera.aspect;
  }

  syncProfile(p: PostProfileConfig, ditherSeed: number): void {
    this.uDitherSeed.value = ditherSeed;
    this.uExposure.value = p.exposure;
    this.uBloomStrength.value = p.bloomStrength;
    this.uBloomRadius.value = p.bloomRadius;
    this.uBloomThreshold.value = p.bloomThreshold;

    this.uFlareIntensity.value = p.lensFlareIntensity;
    this.uFlareThreshold.value = p.lensFlareThreshold;
    this.uFlareGhosts.value = p.lensFlareGhosts;
    this.uFlareHalo.value = p.lensFlareHalo;
    this.uFlareChromatic.value = p.lensFlareChromatic;

    this.uBokehFocusDistance.value = p.bokehFocusDistance;
    this.uBokehAperture.value = p.bokehAperture;
    this.uBokehMaxBlur.value = p.bokehMaxBlur;

    this.uGtaoIntensity.value = p.gtaoIntensity;
    this.uGtaoRadius.value = p.gtaoRadius;

    this.uSharpenStrength.value = p.sharpenStrength;
    this.uChromaticAberration.value = p.chromaticAberration;
    this.uFilmGrainStrength.value = p.filmGrainStrength;
    this.uVignetteStrength.value = p.vignetteStrength;
    this.uVignetteSmoothness.value = p.vignetteSmoothness;
    this.uSaturation.value = p.saturation;
    this.uContrast.value = p.contrast;
    this.uBrightness.value = p.brightness;
    this.uDitherStrength.value = p.ditherStrength;

    _tintScratch.setHex(p.tintHex);
    this.uTintColor.value.copy(_tintScratch);
    this.uTintStrength.value = p.tintStrength;

    if (p.lensFlareIntensity > 0.001) this.raised.lensFlare = true;
    if (p.bokehAperture > 0.001) this.raised.bokeh = true;
    if (p.gtaoIntensity > 0.001) this.raised.gtao = true;

    this.syncCameraUniforms();
    this.ensureGraph();
  }

  resetTemporalHistory(): void {
    this.traaNode?.resetHistory();
    if (this.renderPipeline) {
      this.renderPipeline.needsUpdate = true;
    }
  }

  render(): void {
    this.renderPipeline?.render();
  }

  private ensureGraph(): void {
    const key = this.getGraphKey();
    if (key === this.currentGraphKey && this.renderPipeline) return;
    this.currentGraphKey = key;
    this.rebuildGraph();
  }

  private disposeGraphResources(): void {
    this.traaNode?.dispose();
    this.traaNode = null;
    for (let i = 0; i < this.graphDisposables.length; i++) {
      this.graphDisposables[i]!.dispose();
    }
    this.graphDisposables.length = 0;
    this.renderPipeline?.dispose();
    this.renderPipeline = null;
  }

  private rebuildGraph(): void {
    this.disposeGraphResources();

    const f = this.flags;
    const effectiveBloom: BloomMode = f.bloomMode === 'fft' && !this.isWebGPU ? 'pyramid' : f.bloomMode;
    const useTemporal = f.aaMode === 'taa';
    const needNormalMrt = this.isOn('gtao') || f.debugView === 'normal' || f.debugView === 'gtao';
    const needVelocityMrt = useTemporal || f.debugView === 'velocity';

    // 1. Scene Pass + Dynamic MRT (normal only for GTAO/debug, velocity only for TRAA/debug)
    const scenePass = pass(this.scene, this.camera);
    this.graphDisposables.push(scenePass);
    if (needNormalMrt || needVelocityMrt) {
      const mrtTargets: Record<string, THREE.Node> = { output };
      if (needNormalMrt) {
        mrtTargets.normal = vec4(
          normalView.xy.mul(0.5).add(0.5),
          max(normalView.z, float(0.0)),
          float(1.0)
        );
      }
      if (needVelocityMrt) {
        mrtTargets.velocity = velocity;
      }
      scenePass.setMRT(mrt(mrtTargets));
    }

    const sceneColorNode = scenePass.getTextureNode('output') as unknown as Vec4Node;
    const sceneColorTex = (scenePass.getTextureNode('output') as THREE.TextureNode).value;
    const sceneDepthTexNode = scenePass.getTextureNode('depth') as THREE.TextureNode;
    const sceneDepthTex = sceneDepthTexNode.value;

    // Fast-path debug views inspecting scene depth / MRT directly
    if (f.debugView === 'depth') {
      const linZ = perspectiveDepthToViewZ(sceneDepthTexNode.r, this.uCamNear, this.uCamFar).negate();
      const vis = clamp(linZ.div(max(this.uCamFar.mul(0.15), float(1.0))), 0.0, 1.0);
      this.renderPipeline = new THREE.RenderPipeline(
        this.renderer,
        vec4(vec3(float(1.0).sub(vis)), 1.0)
      );
      this.renderPipeline.outputColorTransform = false;
      return;
    }

    if (f.debugView === 'normal') {
      const nNode = scenePass.getTextureNode('normal') as unknown as Vec4Node;
      this.renderPipeline = new THREE.RenderPipeline(this.renderer, vec4(nNode.rgb, 1.0));
      this.renderPipeline.outputColorTransform = false;
      return;
    }

    if (f.debugView === 'velocity') {
      const vNode = scenePass.getTextureNode('velocity') as unknown as Vec4Node;
      const vis = clamp(vec3(abs(vNode.x).mul(20.0), abs(vNode.y).mul(20.0), float(0.0)), 0.0, 1.0);
      this.renderPipeline = new THREE.RenderPipeline(this.renderer, vec4(vis, 1.0));
      this.renderPipeline.outputColorTransform = false;
      return;
    }

    let workingHdr: Vec4Node = sceneColorNode;

    // 2. Optional 0-Mat4 R8Unorm GTAO + Jimenez Multi-Bounce Colored AO
    if (this.isOn('gtao') || f.debugView === 'gtao') {
      const sceneNormalTexNode = scenePass.getTextureNode('normal') as THREE.TextureNode;
      const gtao = buildCustomGtaoPass(
        sceneDepthTexNode,
        sceneDepthTex,
        sceneNormalTexNode,
        useTemporal,
        {
          invRes: this.uInvRes,
          tanHalfFovX: this.uTanHalfFovX,
          tanHalfFovY: this.uTanHalfFovY,
          camNear: this.uCamNear,
          camFar: this.uCamFar,
          radius: this.uGtaoRadius,
          intensity: this.uGtaoIntensity,
          ditherSeed: this.uDitherSeed,
        }
      );
      this.graphDisposables.push(...gtao.disposables);
      if (f.debugView === 'gtao') {
        this.renderPipeline = new THREE.RenderPipeline(this.renderer, vec4(vec3(gtao.aoNode.r), 1.0));
        this.renderPipeline.outputColorTransform = false;
        return;
      }
      const coloredAo = multiBounceAONode(gtao.aoNode.r, workingHdr.rgb);
      workingHdr = vec4(workingHdr.rgb.mul(coloredAo), workingHdr.a);
    }

    // 3. Optional 2-Pass CoC-Gated Optical Bokeh (DoF)
    if (this.isOn('bokeh')) {
      const bokeh = buildCustomBokehPasses(workingHdr, sceneDepthTexNode, sceneDepthTex, useTemporal, {
        aspect: this.uAspect,
        camNear: this.uCamNear,
        camFar: this.uCamFar,
        focusDistance: this.uBokehFocusDistance,
        aperture: this.uBokehAperture,
        maxBlur: this.uBokehMaxBlur,
        ditherSeed: this.uDitherSeed,
      });
      this.graphDisposables.push(...bokeh.disposables);
      workingHdr = bokeh.bokehNode;
    }

    // 4. Custom Bloom (Jimenez 13-tap Karis Pyramid OR 512^2 SRAM 2D Optical FFT)
    let bloomVisNode: Vec4Node | null = null;
    // The flare reads the bloom before its strength, so the two are tuned separately.
    let flareSourceNode: Vec4Node = workingHdr;
    let flareSourceTex: THREE.Texture = sceneColorTex;
    let flareUvScale = 1.0;
    let flareUvOffset = 0.0;

    if (effectiveBloom === 'fft') {
      const fftNode = new CustomFftBloomNode(
        sceneColorNode,
        { threshold: this.uBloomThreshold, radius: this.uBloomRadius },
        () =>
          this.uBloomStrength.value > 0.001 ||
          f.debugView === 'flare' ||
          (this.isOn('lensFlare') && this.uFlareIntensity.value > 0.001)
      );
      this.graphDisposables.push(fftNode);
      const fftTexNode = fftNode.getTextureNode();
      const mappedUv = uv()
        .mul(float(CustomFftBloomNode.UV_SCALE))
        .add(float(CustomFftBloomNode.UV_OFFSET));
      const fftSample = texture(fftNode.outputTexture, mappedUv, float(0.0));
      const depTouch = (fftTexNode as unknown as Vec4Node).rgb.mul(0.0);
      const bloomRgb = fftSample.rgb.add(depTouch).mul(this.uBloomStrength);
      bloomVisNode = vec4(bloomRgb, 1.0);
      workingHdr = vec4(workingHdr.rgb.add(bloomRgb), workingHdr.a);

      flareSourceNode = fftTexNode as unknown as Vec4Node;
      flareSourceTex = fftNode.outputTexture;
      flareUvScale = CustomFftBloomNode.UV_SCALE;
      flareUvOffset = CustomFftBloomNode.UV_OFFSET;
    } else if (effectiveBloom === 'pyramid') {
      const pyr = buildCustomPyramidBloom(sceneColorNode, sceneColorTex, this.useRg11b10, {
        strength: this.uBloomStrength,
        radius: this.uBloomRadius,
        threshold: this.uBloomThreshold,
        invRes: this.uInvRes,
      });
      this.graphDisposables.push(...pyr.disposables);
      bloomVisNode = pyr.bloomNode;
      workingHdr = vec4(workingHdr.rgb.add(pyr.bloomNode.rgb), workingHdr.a);

      flareSourceNode = pyr.flareSourceNode;
      flareSourceTex = pyr.flareSourceTexObj;
    }

    if (f.debugView === 'bloom') {
      const outBloom = bloomVisNode ?? vec4(0.0, 0.0, 0.0, 1.0);
      this.renderPipeline = new THREE.RenderPipeline(
        this.renderer,
        vec4(clamp(outBloom.rgb, 0.0, 1.0), 1.0)
      );
      this.renderPipeline.outputColorTransform = false;
      return;
    }

    // 5. Optional 0.25x Screen-Space Optical Lens Flare (reuses bloom texture — 0 extra high-pass!)
    if (this.isOn('lensFlare') || f.debugView === 'flare') {
      const flareRtt = buildCustomLensFlarePass({
        sourceNode: flareSourceNode,
        sourceTexObj: flareSourceTex,
        uvScale: flareUvScale,
        uvOffset: flareUvOffset,
        useRg11b10: this.useRg11b10,
        u: {
          aspect: this.uAspect,
          intensity: this.uFlareIntensity,
          threshold: this.uFlareThreshold,
          ghosts: this.uFlareGhosts,
          halo: this.uFlareHalo,
          chromatic: this.uFlareChromatic,
        },
      });
      this.graphDisposables.push(flareRtt);
      if (f.debugView === 'flare') {
        this.renderPipeline = new THREE.RenderPipeline(
          this.renderer,
          vec4(clamp((flareRtt as unknown as Vec4Node).rgb, 0.0, 1.0), 1.0)
        );
        this.renderPipeline.outputColorTransform = false;
        return;
      }
      workingHdr = vec4(workingHdr.rgb.add((flareRtt as unknown as Vec4Node).rgb), workingHdr.a);
    }

    // 6. Pre-AA Linear Grading + Custom Tonemap (AgX / ACES / Neutral) + sRGB
    const preAA = createPreAATonemapNode(workingHdr, f.toneMapMode, {
      exposure: this.uExposure,
      saturation: this.uSaturation,
      contrast: this.uContrast,
      brightness: this.uBrightness,
      tintColor: this.uTintColor.rgb,
      tintStrength: this.uTintStrength,
    });

    // Render pre-AA perceptual RGBA8Unorm buffer when an AA pass needs neighborhood reads
    let aaNode: Vec4Node = preAA;
    let aaTexObj: THREE.Texture | null = null;

    if (f.aaMode !== 'none') {
      const preAARtt = rtt(preAA, null, null, {
        depthBuffer: false,
        type: THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      preAARtt.renderTarget!.texture.name = 'Post.PreAA';
      this.graphDisposables.push(preAARtt);

      if (f.aaMode === 'taa') {
        const velNode = scenePass.getTextureNode('velocity') as THREE.TextureNode;
        const depthTexNode = scenePass.getTextureNode('depth') as THREE.TextureNode;
        this.traaNode = new CustomTraaNode(
          preAARtt as unknown as Vec4Node & { renderTarget?: THREE.RenderTarget },
          depthTexNode,
          velNode,
          this.camera
        );
        aaNode = this.traaNode.getTextureNode() as unknown as Vec4Node;
        aaTexObj = this.traaNode.getTextureNode().value;
      } else if (f.aaMode === 'fxaa') {
        const fxaaRtt = buildCustomFxaaPass(
          preAARtt as unknown as Vec4Node,
          preAARtt.renderTarget!.texture,
          this.uInvRes
        );
        this.graphDisposables.push(fxaaRtt);
        aaNode = fxaaRtt as unknown as Vec4Node;
        aaTexObj = fxaaRtt.renderTarget!.texture;
      } else {
        // SMAA 1x in perceptual sRGB space
        const smaaNode = smaa(preAARtt);
        this.graphDisposables.push(smaaNode);
        const smaaTexNode = smaaNode.getTextureNode();
        aaNode = smaaTexNode as unknown as Vec4Node;
        aaTexObj = smaaTexNode.value;
      }
    }

    // 7. Final Post-AA Mastering Pass (CAS-lite sharpen, CA, vignette, PCG32 grain, final TPDF IGN 1/255 dither)
    const finalOutput = createFinalMasteringNode(aaNode, aaTexObj, {
      aspect: this.uAspect,
      invRes: this.uInvRes,
      sharpenStrength: this.uSharpenStrength,
      chromaticAberration: this.uChromaticAberration,
      filmGrainStrength: this.uFilmGrainStrength,
      vignetteStrength: this.uVignetteStrength,
      vignetteSmoothness: this.uVignetteSmoothness,
      ditherStrength: this.uDitherStrength,
      ditherSeed: this.uDitherSeed,
    });

    this.renderPipeline = new THREE.RenderPipeline(this.renderer, finalOutput);
    this.renderPipeline.outputColorTransform = false;
  }

  dispose(): void {
    this.disposeGraphResources();
    this.currentGraphKey = '';
  }
}
