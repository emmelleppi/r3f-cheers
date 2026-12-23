import type { DrinkName } from '@scenes/sceneConfig';

/** Tiny printed emblems, sized to stay legible on a 44px cap. */
const designs = {
  beer: {
    name: 'Honey Bear',
    kind: 'Lager',
    color: '#ffc64a',
    paper: '#123d36',
    mark: `<path fill="#ffc650" d="M-17-10a7 7 0 1 1 9-9q8-2 16 0a7 7 0 1 1 9 9l4 14-7 11-14 7-14-7-7-11Z"/>
      <path fill="#123d36" d="m-15-6 10 4-5 2ZM15-6 5-2l5 2Z"/>
      <path fill="#fff3c9" d="M0-2 10 8l-1 6-9 5-9-5-1-6Z"/>
      <path fill="#123d36" d="M-6 6H6l-6 6Z"/><path d="M0 11v3" stroke="#123d36" stroke-width="2.5"/>`,
  },
  cola: {
    name: 'Toucan',
    kind: 'Lime cola',
    color: '#ff6653',
    paper: '#ce203c',
    mark: `<g transform="rotate(-23)"><path fill="#155338" d="M-23 10a23 23 0 0 1 46 0Z"/>
      <path fill="#d6f639" stroke="#fff9cd" stroke-width="2.5" d="M-19 9a19 19 0 0 1 38 0ZM0 9v-19M0 9l-14-13M0 9 14-4"/>
      <path stroke="#fff9cd" stroke-width="3" stroke-linecap="round" d="M-13 16h26"/></g>`,
  },
  water: {
    name: 'Little Whale',
    kind: 'Sparkling water',
    color: '#83e7f6',
    paper: '#1369cb',
    mark: `<path fill="#fffbe9" d="M-22 4C-22-12-3-15 5-4q6 9 12 1-7-3-6-12 6 0 9 6 2-6 8-7 1 9-7 13Q19 15-3 15-22 15-22 4"/>
      <circle cx="-13" cy="2" r="2.2" fill="#144c9f"/>
      <path d="M-11-15q-4-7-8-4m13 4q2-7 6-6" stroke="#a9f6ff" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  },
  wine: {
    name: 'Night Fox',
    kind: 'Red wine',
    color: '#e99380',
    paper: '#6f1639',
    mark: `<path fill="#ffc090" d="M-20-19-6-9H6l14-10-4 23L0 22-16 4Z"/>
      <path fill="#671434" d="M-15-5-2 1 0 12 2 1 15-5 0 18Z"/>
      <path fill="#ffefc3" d="M-3-13q-9-9 4-12-6 8 5 10-3 4-9 2Z"/>`,
  },
  grog: {
    name: 'Pirate Grog',
    kind: 'Fuming brew',
    color: '#b5c976',
    paper: '#242634',
    mark: `<g stroke="#fff7d6" stroke-width="4" stroke-linecap="round"><path d="M-16 18 16 6m-32 0 32 12"/></g>
      <path fill="#fff7d6" d="M-7 8v-6c-13-4-8-22 7-22S20-2 7 2v6Z"/>
      <path fill="#242634" d="M-10-9q9-2 8 5-9 5-8-5M10-9Q1-11 2-4q9 5 8-5M0-3l3 5h-6Z"/>`,
  },
  slurp: {
    name: 'Slurp!',
    kind: 'Slime soda',
    color: '#ce9aff',
    paper: '#7130be',
    mark: `<path fill="#ff7cc6" d="M-19-5q-5-14 9-8l21 8q18 5 6 12L-7 14q-16 6-12-7Z"/>
      <path fill="#e1ff3b" stroke="#292337" stroke-width="2" stroke-linejoin="round" d="M0-23 17-22 5-4h10L-12 24l6-20h-10Z"/>`,
  },
} satisfies Record<
  DrinkName,
  { name: string; kind: string; color: string; paper: string; mark: string }
>;

/** One continuous scalloped edge, with the same 21 folds as a real crown. */
const skirt = Array.from({ length: 21 }, (_, i) => {
  const angle = (2 * Math.PI * (i + 1)) / 21;
  return `A6 6 0 0 1 ${(39 * Math.sin(angle)).toFixed(2)} ${(-39 * Math.cos(angle)).toFixed(2)}`;
}).join('');

export function capArt(drink: DrinkName) {
  const { color, paper, mark } = designs[drink];
  return `<svg class="cap" viewBox="-48 -48 96 96" aria-hidden="true">
    <path d="M0-39${skirt}Z" fill="var(--ink)" stroke="var(--ink)" stroke-width="5" transform="translate(0 2)" stroke-linejoin="round"/>
    <path d="M0-39${skirt}Z" fill="${color}" stroke="var(--ink)" stroke-width="2.6" stroke-linejoin="round"/>
    <circle r="39.5" fill="none" stroke="#211631" stroke-opacity=".37" stroke-width="5" stroke-dasharray="1 3" pathLength="84"/>
    <circle r="34" fill="${paper}" stroke="var(--ink)" stroke-width="2"/>
    <circle r="29" fill="none" stroke="${color}" stroke-width="1.75"/>
    <path d="M-25-25Q-11-40 9-35" stroke="#fff" opacity=".65" stroke-width="2.5" fill="none" stroke-linecap="round"/>
    ${mark}</svg>`;
}

export const drinkDetails = (drink: DrinkName) => designs[drink];
