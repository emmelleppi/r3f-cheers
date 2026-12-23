import { type FontName, family } from './fonts';
import { grog } from './grog';
import { type Color, foil, lacquer, type Pen, raised } from './pen';
import { slurm } from './slurm';

export interface LabelDesign {
  /** Half size of the paper and radius of its corners, cm. */
  readonly shape: {
    readonly halfWidth: number;
    readonly halfHeight: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly fonts: readonly FontName[];
  readonly paper: string;
  draw(pen: Pen): void;
}

const small = family('josefin');
const cream = '#fff6df';
const silver = foil('#bdd7ec');

function frame(p: Pen, { shape }: LabelDesign, inset: number, width: number, color: Color) {
  const { halfWidth, halfHeight, top, bottom } = shape;
  p.frame(halfWidth * 100, halfHeight * 100, top * 100, bottom * 100, inset, width, color);
}

/** The two dark stocks share a double rule and type lockup. */
function medallion(p: Pen, design: LabelDesign, metal: Color, name: string, ink: string, drink: string) {
  const w = design.shape.halfWidth * 100;
  frame(p, design, 11, 5, metal);
  frame(p, design, 21, 1.8, metal);
  p.text(name, 0, 163, { font: family('abril'), size: 91, color: raised(ink), width: w * 1.55 });
  p.text(drink, 0, 213, { font: small, size: 30, color: metal, width: w * 1.35, spacing: 0.17 });
}

const bear: LabelDesign = {
  shape: { halfWidth: 2.32, halfHeight: 2.68, top: 2.22, bottom: 0.22 },
  fonts: ['abril', 'josefin'],
  paper: '#052e26',
  draw(p) {
    const gold = foil('#f7b948');
    const green = this.paper;
    medallion(p, this, gold, 'Honey Bear', '#fff2cb', 'LAGER');
    p.at(0, -62, 0, 1, () => {
      for (let j = 0; j < 72; j++) {
        p.at(0, 0, (Math.PI * j) / 36, 1, () => p.line(`M0 134v${j % 3 ? 11.5 : 25}`, 2.6, gold));
      }
      p.ring(0, 0, 124, 3, gold);
      p.both(() => {
        p.circle(68, -55, 31, gold);
        p.circle(68, -55, 17, green);
        p.shape('M0 -80 Q70 -84 84 -12 L96 37 40 77 0 94Z', gold);
        p.shape('M22 -13 L58 -26 48 -6 30 0Z', green);
        p.line('M24 -69 L36 -44 M44 -62 L53 -45', 3, green);
        p.line('M92 64 L68 89 M101 49 L82 79', 3, gold);
      });
      p.shape('M0 -12 L41 34 31 63 0 80 -31 63 -41 34Z', green);
      p.shape('M-19 24 H19 L0 42Z', gold);
      p.line('M0 39V53 M-12 59 L0 53 12 59', 4, gold);
    });
  },
};

const toucan: LabelDesign = {
  shape: { halfWidth: 2.4, halfHeight: 2.4, top: 2.4, bottom: 2.4 },
  fonts: ['shrikhand', 'lilita'],
  paper: '#dc203b',
  draw(p) {
    const white = lacquer(cream);
    p.rays(0, 0, 370, 19, '#ef4233');
    frame(p, this, 10, 5, white);
    p.at(4, -98, 0.18, 1, () => {
      p.shape('M-108 0 A108 108 0 0 1 108 0Z', '#116343');
      p.shape('M-94 0 A94 94 0 0 1 94 0Z', '#d7f549');
      for (let k = 0; k <= 6; k++) {
        const a = (k * Math.PI) / 6;
        p.line(`M0 0 L${94 * Math.cos(a)} ${-94 * Math.sin(a)}`, 5, white);
      }
    });
    p.at(0, 2, -0.18, 1, () => {
      p.shape('M-260 -55 Q-130 -103 0 -68 T260 -55 V88 Q130 125 0 88 T-260 88Z', '#501032');
      p.text('Toucan', 0, 45, { font: family('shrikhand'), size: 139, color: white, width: 425 });
    });
    p.text('LIME COLA', 0, 158, {
      font: family('lilita'),
      size: 47,
      color: white,
      width: 302,
      spacing: 0.052,
    });
    for (const [x, y, r] of [
      [-137, -95, 17],
      [128, 100, 14],
      [160, 119, 6],
      [-125, -143, 8],
      [142, -105, 9],
      [-46, 180, 4],
    ] as const) {
      p.ring(x, y, r, 5, silver);
    }
    p.star(0, 196, 16, '#d7f549');
  },
};

const whale: LabelDesign = {
  shape: { halfWidth: 2.34, halfHeight: 2.68, top: 0.4, bottom: 0.4 },
  fonts: ['fredoka', 'josefin'],
  paper: '#ddfbfa',
  draw(p) {
    p.circle(80, -140, 86, '#ff7651');
    const waves = ['#98e6ee', '#3fc6db', '#0091c9', '#1651b9', '#07318b'];
    for (const [j, ink] of waves.entries()) {
      const y = -158 + j * 24;
      const crest = `M-260 ${y} Q-187 ${y - 65} -114 ${y} T32 ${y} T178 ${y} T324 ${y}`;
      p.shape(`${crest} V300 H-260Z`, ink);
      p.line(crest, j === 2 ? 10 : 4, silver);
    }
    const white = raised(cream);
    p.text('little', 0, 45, { font: family('fredoka'), size: 108, color: white, width: 315 });
    p.text('whale', 0, 142, { font: family('fredoka'), size: 141, color: white, width: 390 });
    p.text('SPARKLING WATER', 0, 220, {
      font: small,
      size: 36,
      color: '#7df6fe',
      width: 370,
      spacing: 0.11,
    });
    p.both(() => p.star(162, 4, 19, '#7df6fe'));
  },
};

const fox: LabelDesign = {
  shape: { halfWidth: 2.13, halfHeight: 2.81, top: 0.06, bottom: 0.06 },
  fonts: ['abril', 'josefin'],
  paper: '#1c1724',
  draw(p) {
    const copper = foil('#e38a58');
    medallion(p, this, copper, 'Night Fox', '#faeee0', 'RED WINE');
    p.at(0, -62, 0, 1, () => {
      p.circle(0, -22, 115, copper);
      p.circle(-30, -41, 96, this.paper);
      for (let k = 0; k < 10; k++) {
        p.line(`M-137 ${70 + k * 8} Q-35 ${20 + k * 9} 137 ${99 + k * 4}`, 2.5, '#934b42');
      }
      p.star(-103, -123, 15, copper);
      p.star(-76, -163, 7, copper);
      p.star(113, -111, 10, copper);
      const head = 'M-98 -78 L-32 -36 32 -36 98 -78 68 23 0 111 -68 23Z';
      p.shape(head, this.paper);
      p.line(head, 6, copper);
      p.both(() => {
        p.shape('M0 88 L34 21 68 -5 43 29Z', copper);
        p.line('M39 -17 L68 -42 62 -22 M15 -9 L22 10 42 -2', 5, copper);
      });
      p.circle(0, 82, 8, copper);
    });
  },
};

export const LABELS = { bear, toucan, whale, fox, grog, slurm };
export type LabelName = keyof typeof LABELS;
