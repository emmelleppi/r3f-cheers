import type { LabelDesign } from './designs';
import { family } from './fonts';
import { type Color, foil, lacquer, type Pen, raised } from './pen';

const ink = '#11132a';
const gold = foil('#ffd346');
const palette: Record<string, Color> = {
  k: ink,
  n: '#262446',
  a: '#564257',
  w: '#fffcf0',
  s: '#c0d2df',
  b: '#6079a4',
  h: '#864020',
  o: '#d67628',
  y: '#ffba44',
  p: '#ffcb9c',
  t: '#de815f',
  r: '#ee2639',
  d: '#891337',
  m: '#561537',
  g: '#30be64',
  e: '#137057',
  l: '#98ef77',
  f: lacquer('#a4fb29'),
  G: gold,
  S: foil('#c2d6e5'),
};

// Each cell is about a screen pixel on a phone. Keep the two faces and the
// mugs on the same grid on both the colour and the finish plates.
function sprite(p: Pen, x: number, y: number, rows: string[]) {
  for (const [j, row] of rows.entries()) {
    for (let i = 0; i < row.length; i++) {
      const color = palette[row[i]!];
      if (color) p.rect((x + i) * 7 - 210, (y + j) * 7 - 122, 7, 7, color);
    }
  }
}

function toast(p: Pen) {
  sprite(p, 0, 3, [
    '...........hhhhhh',
    '.........hhoyyyyyhh',
    '........hoyyyyyyyyyo',
    '.......hoyyooooooyyyo',
    '......hoyoooyyyoooooh',
    '......hyooyyohppphhh',
    '......hooyohhppppph',
    '......hoohpppphkkkh',
    '.....hhhohtpppppkph',
    '...hhoohhptpppppkpph',
    '..hooyohhhttppkpppph',
    '..hyooh..httpppkkkh',
    '.hoooh...httppppph',
    '.hhh.....httppppph',
    '........hpttthhhh',
    '.......kwwpptk',
    '......kswwwppkwk',
    '.....kswwwwspkwwk',
    '....kswwsswwkwswsk',
    '....kwwswswwkwwssk...hh',
    '....kwswwwswskwwbkhhhtp',
    '....kwwwwwssskwwskppppp',
    '...kswwwwwwsskswskppptt',
    '...ksssssssbkswsbkhhh',
    '....kttpppkswwssbk',
    '....kttpppknkkkkkk',
    '....kttpppkkknnGGGk',
    '....kttpppkknnnGkGk',
    '....kttpppkknnnGGGk',
    '....kttpptknnnnnnnk',
    '.....kkkkkkkkkkkkkk',
  ]);
  sprite(p, 32, 0, [
    '................kk...kk',
    '...............knk..kk..kk',
    '....hhhhhh....knkkkkknkk',
    '..hhoooyyohhhkknnnnnnkkkk',
    '.hooyyyoooooohhhhhkkkk..kk',
    'hoyyoohhhoooooooyohhhkk',
    'hoohhdddrrddddooooooohhkk',
    '.hhmdrrrGGrrrrdddhhooyyohk',
    '...hmddrrrrrrrrrrdddhhoohh',
    '....kkkeeggggekkmmmmmmhh',
    '.....kegllggggenkkkkkk',
    '.....kekkggkkkggknkkk',
    '.....kgGkggGkeggeknkkk',
    '....klgggggggggkekknkk',
    '....kkkgggkkkkkkkknknkk',
    '...kkknkkkkknnnkkknkkkkk',
    '..kk.kwwwwkkknnnkkkkkdddk',
    '....kkggggkkknnkkkkddrrrdk',
    '...kkkkkkkkknkkkddrrrrrrdk',
    '.kkkknnnnkkkkkddrrrddrrrrdk',
    '....knnnkkkkdGdrrddrrddrrdk',
    '...kknkkkkkddGdrddrrrrrrrdk',
    '..kk.kkkknkGddrdrrrrrrrrrdk',
    '..kkk.kkknkGdrddrrrrrrrrrdk',
    '...kegkkdknndrdrrrrrrdddrdk',
    '..kggggkdknaGddrrrdddddrrdk',
    '..kegggkdrkaGdrrdddddrrrrdk',
    '...keeekdrkandddrrrrrrrrrdk',
    '....kkkddrknnGdrrrrrrrrrddk',
    '......kdddkakGdrrrrrrrddddk',
    '.......kkkknnkddddddddddmdk',
    '.........kknnkGmmmmmmmmmmmk',
    '.........knnnkGddrrrrdddrdk',
    '.........kkkkkkkkkkkkkkkkkk',
  ]);
  // Two pewter tankards, brimming with luminous green grog.
  sprite(p, 19, 17, [
    '.......ff',
    '.....fffff...ff',
    '....ffflfff.fffff',
    '...kSSSSSSkkSSSSSSk',
    '.kkksSbbbnkknbbbSskkk',
    'kSSksSbbbnkknbbbSskSSk',
    'tppksSbbbnkknbbbSskglggk',
    'tppksSbbbnkknbbbSskgggek',
    'kSSksSbbbnkknbbbSskSSkek',
    '.kkksSbbbnkknbbbSskkk',
    '...kSSSSSSkkSSSSSSk',
    '...kkkkkkkkkkkkkkkk',
  ]);
  sprite(p, 22, 9, [
    '......ee',
    '..gg..gg......e',
    '..lf.........gg',
    '.....ge..eg',
    '.....ff..fg',
    '......fg.gf..gf',
    '.gg...ffgg',
    '.......ffg',
    '.......ggg',
  ]);
}

export const grog: LabelDesign = {
  shape: { halfWidth: 2.45, halfHeight: 2.74, top: 0.1, bottom: 0.1 },
  fonts: ['jersey'],
  paper: '#9cbdd3',
  draw(p) {
    const font = family('jersey');
    // A woven ground behind the pixel art, aligned with the sprite cells.
    for (let x = -217; x <= 217; x += 7) p.rect(x, -248, 1, 496, '#91b2c9');
    for (let y = -248; y <= 248; y += 7) p.rect(-218, y, 436, 1, '#a9cadc');
    p.frame(245, 274, 10, 10, 17, 7, ink);
    p.frame(245, 274, 10, 10, 24, 3, '#d4e4e6');
    for (const [offset, color] of [
      [10, '#d83c73'],
      [5, '#ffdc36'],
      [0, raised('#121862')],
    ] as const) {
      p.text('GROG!!!', offset - 5, -136 + offset, { font, size: 176, width: 390, color });
    }
    toast(p);
    p.text('Drink of choice for', 0, 165, { font, size: 52, width: 395, color: ink });
    p.text('Mighty Pirates!', 0, 222, { font, size: 66, width: 390, color: raised(ink) });
  },
};
