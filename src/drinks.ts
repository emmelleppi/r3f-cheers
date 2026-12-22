import type { LabelDesign } from './bottle/label';

export interface Drink {
  readonly name: string;
  readonly liquidColor: string;
  /** Centimetres of liquid that give that colour. */
  readonly depth: number;
  readonly glassColor: string;
  readonly capColor: string;
  /** Dissolved gas, 1 = beer. */
  readonly gas: number;
  readonly foam: number;
  /** How quickly the foam collapses, 1 = beer. */
  readonly foamDecay: number;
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

export const DRINKS = {
  beer: {
    name: 'Beer', liquidColor: '#e08a12', depth: 5, glassColor: '#9fd8b4', capColor: '#d9a520',
    gas: 1, foam: 1, foamDecay: 1, lace: 1, foamThin: '#efd5a0', foamThick: '#fcf6e8', chill: 1, drag: 0.7,
    label: { title: 'LAGER', kind: 'Slow brewed', detail: '33 cl  ·  4.8% vol', paper: '#f7efdc', ink: '#1f3b2c', accent: '#e2a126', motif: 'sun' },
  },
  cola: {
    name: 'Cola', liquidColor: '#64210a', depth: 2.9, glassColor: '#cfe9da', capColor: '#c4281f',
    gas: 1.7, foam: 1.2, foamDecay: 5, lace: 0, foamThin: '#b07a45', foamThick: '#e3c49b', chill: 1, drag: 0.75,
    label: { title: 'COLA', kind: 'Extra fizzy', detail: '33 cl  ·  Kola nut & lime', paper: '#c4281f', ink: '#fff3e2', accent: '#7d120d', motif: 'bubbles' },
  },
  water: {
    name: 'Sparkling water', liquidColor: '#e3f4f8', depth: 9, glassColor: '#c3e4ee', capColor: '#3f86c4',
    gas: 2, foam: 0.5, foamDecay: 14, lace: 0, foamThin: '#e8f3f6', foamThick: '#ffffff', chill: 0.9, drag: 0.55,
    label: { title: 'ACQUA', kind: 'Sparkling spring', detail: '33 cl  ·  Serve cold', paper: '#f2f8fa', ink: '#1d4f7c', accent: '#7fc0de', motif: 'waves' },
  },
  wine: {
    name: 'Red wine', liquidColor: '#a80f2c', depth: 4.6, glassColor: '#8fae6c', capColor: '#4a0d1a',
    gas: 0, foam: 0.35, foamDecay: 6, lace: 0, foamThin: '#a8455b', foamThick: '#e6b3bd', chill: 0.35, drag: 0.65,
    label: { title: 'ROSSO', kind: 'Vino da tavola', detail: '33 cl  ·  12.5% vol', paper: '#f4ecdf', ink: '#4a0d1a', accent: '#8d1f38', motif: 'grapes' },
  },
} satisfies Record<string, Drink>;

export type DrinkName = keyof typeof DRINKS;
export const DRINK_NAMES = Object.keys(DRINKS) as DrinkName[];

/** ?drink=beer|cola|water|wine */
export function askedDrink(): DrinkName {
  const asked = new URLSearchParams(location.search).get('drink');
  return DRINK_NAMES.find((name) => name === asked) ?? 'beer';
}
