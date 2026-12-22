import type { LabelDesign } from '@bottle/label';
import type { PostProfileConfig } from '@core/Types';

export interface Drink {
  readonly name: string;
  readonly liquidColor: string;
  /** Centimetres of liquid that give that colour. */
  readonly depth: number;
  readonly glassColor: string;
  readonly capColor: string;
  /** Dissolved gas, 1 = beer. */
  readonly gas: number;
  /** Share of the bubble chains that keep going when nobody shakes the bottle, 0..1. */
  readonly restless: number;
  /** How much foam shaking and bursting bubbles make. */
  readonly foam: number;
  /** Share of the liquid that can turn into foam, 0..1. */
  readonly foamLimit: number;
  /** Centimetres of liquid that are foam when it has just been poured, and once the head is gone. */
  readonly head: number;
  readonly film: number;
  /** Seconds the head takes to lose about two thirds of its height. */
  readonly foamLife: number;
  /** Bubbles in the foam: their size in cm, and how much the liquid shows between them, 0..1. */
  readonly bubbleSize: number;
  readonly bubbleGaps: number;
  /** Foam that stays on the glass. */
  readonly lace: number;
  readonly foamThin: string;
  readonly foamThick: string;
  /** How cold it is served: 1 covers the glass in condensation. */
  readonly chill: number;
  /** How quickly it stops moving, 1/s. */
  readonly drag: number;
  readonly label: LabelDesign;
}

/**
 * Approved look. Rule (AGENTS.md of the template): technical refactors and optimisations never
 * change these values, only an explicit request does.
 */
export const LOOK = {
  /** Height of the liquid in the bottle, cm. */
  level: 12,
  camera: { fov: 30, near: 10, far: 200, height: 18, lookAt: 11.5, distance: 60, minWidth: 34 },
  /** Colour of a cloudless wall, and of the page while loading. */
  paper: 0.94,
  post: {
    exposure: 1,
    bloomStrength: 0.18,
    bloomRadius: 0.4,
    bloomThreshold: 1.4,
    vignetteStrength: 0.2,
    vignetteSmoothness: 0.6,
    saturation: 1,
    contrast: 1,
    tintStrength: 0,
  } satisfies Partial<PostProfileConfig>,
} as const;

export const DRINKS = {
  beer: {
    name: 'Beer',
    liquidColor: '#e08a12',
    depth: 5,
    glassColor: '#9fd8b4',
    capColor: '#d9a520',
    gas: 1,
    restless: 0.5,
    foam: 3.2,
    foamLimit: 0.16,
    head: 0.85,
    film: 0.1,
    foamLife: 9,
    bubbleSize: 0.05,
    bubbleGaps: 0.12,
    lace: 1,
    foamThin: '#f6cf98',
    foamThick: '#ffe2d8',
    chill: 1,
    drag: 0.7,
    label: {
      title: 'LAGER',
      kind: 'Slow brewed',
      detail: '33 cl  ·  4.8% vol',
      paper: '#f7efdc',
      ink: '#1f3b2c',
      accent: '#e2a126',
      motif: 'sun',
    },
  },
  cola: {
    name: 'Cola',
    liquidColor: '#64210a',
    depth: 2.9,
    glassColor: '#cfe9da',
    capColor: '#c4281f',
    gas: 1.7,
    restless: 0.25,
    foam: 4.5,
    foamLimit: 0.15,
    head: 0.6,
    film: 0.05,
    foamLife: 4,
    bubbleSize: 0.07,
    bubbleGaps: 0.5,
    lace: 0,
    foamThin: '#b07a45',
    foamThick: '#e3c49b',
    chill: 1,
    drag: 0.75,
    label: {
      title: 'COLA',
      kind: 'Extra fizzy',
      detail: '33 cl  ·  Kola nut & lime',
      paper: '#c4281f',
      ink: '#fff3e2',
      accent: '#7d120d',
      motif: 'bubbles',
    },
  },
  water: {
    name: 'Sparkling water',
    liquidColor: '#e3f4f8',
    depth: 9,
    glassColor: '#c3e4ee',
    capColor: '#3f86c4',
    gas: 1.4,
    restless: 0.08,
    foam: 0.5,
    foamLimit: 0.06,
    head: 0,
    film: 0,
    foamLife: 0.8,
    bubbleSize: 0.08,
    bubbleGaps: 0.9,
    lace: 0,
    foamThin: '#e8f3f6',
    foamThick: '#ffffff',
    chill: 0.55,
    drag: 0.55,
    label: {
      title: 'ACQUA',
      kind: 'Sparkling spring',
      detail: '33 cl  ·  Serve cold',
      paper: '#f2f8fa',
      ink: '#1d4f7c',
      accent: '#7fc0de',
      motif: 'waves',
    },
  },
  wine: {
    name: 'Red wine',
    liquidColor: '#b00a26',
    depth: 2.6,
    glassColor: '#8fae6c',
    capColor: '#4a0d1a',
    gas: 0,
    restless: 0,
    foam: 0.35,
    foamLimit: 0.06,
    head: 0,
    film: 0,
    foamLife: 1.5,
    bubbleSize: 0.08,
    bubbleGaps: 0.6,
    lace: 0,
    foamThin: '#a8455b',
    foamThick: '#e6b3bd',
    chill: 0.35,
    drag: 0.65,
    label: {
      title: 'ROSSO',
      kind: 'Vino da tavola',
      detail: '33 cl  ·  12.5% vol',
      paper: '#f4ecdf',
      ink: '#4a0d1a',
      accent: '#8d1f38',
      motif: 'grapes',
    },
  },
} satisfies Record<string, Drink>;

export type DrinkName = keyof typeof DRINKS;
export const DRINK_NAMES = Object.keys(DRINKS) as DrinkName[];

/** `?drink=beer|cola|water|wine` */
export function askedDrink(): DrinkName {
  const asked = new URLSearchParams(window.location.search).get('drink');
  return DRINK_NAMES.find((name) => name === asked) ?? 'beer';
}
