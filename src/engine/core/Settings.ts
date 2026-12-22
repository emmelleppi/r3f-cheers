export type AAMode = 'smaa' | 'taa' | 'fxaa' | 'none';
export type BloomMode = 'pyramid' | 'fft' | 'none';
export type ToneMapMode = 'agx' | 'aces' | 'neutral';
/** Optional post pass: `auto` turns it on once the post profile raises its intensity from zero. */
export type PassMode = 'auto' | 'on' | 'off';
export type DebugViewMode = 'final' | 'depth' | 'bloom' | 'flare' | 'gtao' | 'normal' | 'velocity';

export interface EngineSettings {
  /** Explicit DPR override; 0 = auto (capped at maxDpr) */
  dpr: number;
  maxDpr: number;
  usePixelBudget: boolean;
  maxPixels: number;
  mobileMaxPixels: number;
  /** Static internal render resolution multiplier in (0.25..1.0], default 1.0 (NEVER dynamic/adaptive) */
  renderScale: number;
  /** Anti-aliasing mode: SMAA default, TAA when using MRT velocity, FXAA Lottes, or none. MSAA is NEVER enabled unless useMSAA=true. */
  aaMode: AAMode;
  /** Bloom mode: Jimenez Karis Pyramid default, 512^2 SRAM 2D FFT, or none */
  bloomMode: BloomMode;
  /** Tone mapping operator */
  toneMapMode: ToneMapMode;
  /** Optional post passes enabled at boot */
  lensFlare: boolean;
  bokeh: boolean;
  gtao: boolean;
  /** Post-processing buffer inspector mode (dev only) */
  debugView: DebugViewMode;
  /** Hardware MSAA (off by default — enable only when explicitly requested on pure forward scenes) */
  useMSAA: boolean;
  /** When true, aborts with a clean WebGPU-required fallback instead of falling back to WebGL 2 */
  requireWebGPU: boolean;
  forceWebGL: boolean;
  /** Enables lazy-loaded Tweakpane + OrbitControls (?debug). Development only: ignored in production builds. */
  debug: boolean;
  /** Enables FPS / CPU / GPU ms telemetry HUD (?stats) */
  stats: boolean;
  /** Performance panel for real devices (?profile). Loaded on demand, also in production. */
  profile: boolean;
  /** Optional deterministic fixed clock in seconds (?fixTime=2.5) for pixel-identical regression checks */
  fixTime: number | null;
  skipIntro: boolean;
  hideUi: boolean;
  startSection: string;
  minPreloadSec: number;
  mobileBreakpoint: number;
  assetsBaseUrl: string;
}

/** Query keys permitted even in production builds. */
const PROD_ALLOWED_QUERY_KEYS = new Set<string>(['stats', 'profile', 'backend', 'dpr', 'scale']);

export function createSettings(overrides?: Partial<EngineSettings>): EngineSettings {
  const settings: EngineSettings = {
    dpr: 0,
    maxDpr: 1.5,
    usePixelBudget: true,
    maxPixels: 2560 * 1440,
    mobileMaxPixels: 1_000_000,
    renderScale: 1,
    aaMode: 'smaa',
    bloomMode: 'pyramid',
    toneMapMode: 'agx',
    lensFlare: false,
    bokeh: false,
    gtao: false,
    debugView: 'final',
    useMSAA: false,
    requireWebGPU: false,
    forceWebGL: false,
    debug: false,
    stats: false,
    profile: false,
    fixTime: null,
    skipIntro: false,
    hideUi: false,
    startSection: '',
    minPreloadSec: 0.45,
    mobileBreakpoint: 768,
    assetsBaseUrl: '/',
    ...overrides,
  };

  applyQueryOverrides(settings);
  return settings;
}

function parseBool(raw: string): boolean {
  return raw === '' || raw === '1' || raw.toLowerCase() === 'true';
}

function parseNum(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function applyQueryOverrides(settings: EngineSettings): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const isProd = import.meta.env.PROD;

  const canRead = (key: string): boolean =>
    params.has(key) && (!isProd || PROD_ALLOWED_QUERY_KEYS.has(key));

  if (canRead('backend')) {
    const val = params.get('backend')?.toLowerCase();
    if (val === 'webgl' || val === 'webgl2') settings.forceWebGL = true;
  }
  if (canRead('debug')) {
    settings.debug = parseBool(params.get('debug') ?? '1');
  }
  if (canRead('stats')) {
    settings.stats = parseBool(params.get('stats') ?? '1');
  }
  if (canRead('profile')) {
    settings.profile = parseBool(params.get('profile') ?? '1');
  }
  if (canRead('dpr')) {
    settings.dpr = Math.max(0.5, parseNum(params.get('dpr') ?? '0', settings.dpr));
  }
  if (canRead('scale')) {
    const s = parseNum(params.get('scale') ?? '1', settings.renderScale);
    settings.renderScale = Math.min(1, Math.max(0.25, s));
  }
  if (canRead('fixTime')) {
    const t = parseNum(params.get('fixTime') ?? '0', 0);
    settings.fixTime = Math.max(0, t);
    settings.skipIntro = true;
  }
  if (canRead('skipIntro')) {
    settings.skipIntro = parseBool(params.get('skipIntro') ?? '1');
  }
  if (canRead('hideUi')) {
    settings.hideUi = parseBool(params.get('hideUi') ?? '1');
  }
  if (canRead('section')) {
    settings.startSection = params.get('section') ?? '';
  }
  if (canRead('aa')) {
    const v = params.get('aa')?.toLowerCase();
    if (v === 'smaa' || v === 'taa' || v === 'fxaa' || v === 'none') settings.aaMode = v;
  }
  if (canRead('bloom')) {
    const v = params.get('bloom')?.toLowerCase();
    if (v === 'pyramid' || v === 'fft' || v === 'none') settings.bloomMode = v;
  }
  if (canRead('tonemap')) {
    const v = params.get('tonemap')?.toLowerCase();
    if (v === 'agx' || v === 'aces' || v === 'neutral') settings.toneMapMode = v;
  }
  if (canRead('flare')) {
    settings.lensFlare = parseBool(params.get('flare') ?? '1');
  }
  if (canRead('bokeh')) {
    settings.bokeh = parseBool(params.get('bokeh') ?? '1');
  }
  if (canRead('gtao')) {
    settings.gtao = parseBool(params.get('gtao') ?? '1');
  }
  if (canRead('debugView')) {
    const v = params.get('debugView')?.toLowerCase();
    if (
      v === 'final' ||
      v === 'depth' ||
      v === 'bloom' ||
      v === 'flare' ||
      v === 'gtao' ||
      v === 'normal' ||
      v === 'velocity'
    ) {
      settings.debugView = v;
    }
  }
}
