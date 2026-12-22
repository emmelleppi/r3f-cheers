import { type FontName, family } from './fonts';
import type { Pen } from './pen';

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

const SMALL = family('josefin');

/** A bear in front of the sun, on a round badge. */
const bear: LabelDesign = {
  shape: { halfWidth: 2.45, halfHeight: 2.45, top: 2.45, bottom: 2.45 },
  fonts: ['lilita', 'josefin'],
  paper: '#1d4a38',
  draw(pen) {
    const cream = '#fff1d0';
    const honey = '#ffb52e';
    const fur = '#9a5420';
    const dark = '#3a1d0d';
    const font = family('lilita');
    pen.ring(0, 0, 234, 5, honey);
    pen.arch('HONEY BEAR', 171, 'top', { font, size: 70, color: cream, spacing: 0.04 });
    pen.arch('LAGER', 219, 'bottom', { font, size: 62, color: honey, spacing: 0.12 });
    pen.both(() => pen.star(190, 72, 17, honey));

    const disc = 'M -150 0 A 150 150 0 1 1 150 0 A 150 150 0 1 1 -150 0 Z';
    pen.shape(disc, honey);
    pen.inside(disc, () => {
      pen.rays(0, 20, 220, 14, '#ffcb5c');
      // Shoulders.
      pen.ellipse(0, 172, 112, 82, fur);
    });
    pen.both(() => {
      pen.circle(74, -62, 36, fur);
      pen.circle(74, -62, 20, '#e9a565');
    });
    pen.ellipse(0, 8, 108, 96, fur);
    pen.both(() => {
      pen.ellipse(66, 34, 20, 14, '#e27b4f');
      pen.circle(46, -8, 13, dark);
      pen.circle(50, -13, 4.5, '#ffffff');
      pen.line('M 32 -42 Q 46 -52 60 -42', 7, dark);
    });
    pen.ellipse(0, 46, 52, 42, '#f3c58c');
    pen.shape('M -21 18 Q 0 8 21 18 Q 20 38 0 42 Q -20 38 -21 18 Z', dark);
    pen.ellipse(-7, 21, 6, 3.5, '#8a5a3c');
    pen.shape('M -26 54 Q 0 64 26 54 Q 22 82 0 82 Q -22 82 -26 54 Z', dark);
    pen.shape('M -15 74 Q 0 62 15 74 Q 8 82 0 82 Q -8 82 -15 74 Z', '#e8604c');
  },
};

/** The beak carries all the colours, the rest stays simple. */
const toucan: LabelDesign = {
  shape: { halfWidth: 2.4, halfHeight: 2.4, top: 0.6, bottom: 0.6 },
  fonts: ['shrikhand', 'josefin'],
  paper: '#e8432e',
  draw(pen) {
    const cream = '#fff0d6';
    const black = '#20161c';
    const leaf = '#128a72';
    pen.line(
      'M -174 -224 H 174 A 50 50 0 0 1 224 -174 V 174 A 50 50 0 0 1 174 224 H -174 A 50 50 0 0 1 -224 174 V -174 A 50 50 0 0 1 -174 -224 Z',
      5,
      cream
    );
    pen.circle(0, -72, 128, '#ffc93d');
    // Palm leaves behind the bird.
    const frond = (x: number, y: number, turn: number, size: number, color: string) =>
      pen.at(x, y, turn, size, () => {
        pen.shape('M 0 0 C 30 -38 92 -44 138 -8 C 96 26 34 32 0 0 Z', color);
        pen.line('M 8 -1 Q 70 -16 126 -8', 4, '#0b6a58');
      });
    frond(-46, 34, Math.PI + 0.5, 1.05, leaf);
    frond(-50, 38, Math.PI - 0.1, 1.1, '#17a588');
    frond(46, 40, -0.42, 1.05, leaf);
    frond(50, 42, 0.08, 1.1, '#17a588');
    // Tail and body.
    pen.shape('M -78 20 L -94 62 L -58 62 L -40 24 Z', black);
    pen.shape(
      'M -84 -92 C -88 -150 -18 -164 8 -128 C 30 -90 24 40 -30 52 C -86 52 -92 -20 -84 -92 Z',
      black
    );
    pen.shape(
      'M -34 -112 C 0 -122 20 -100 16 -66 C 12 -34 -30 -34 -42 -62 C -48 -82 -48 -104 -34 -112 Z',
      '#ffffff'
    );
    pen.shape('M -42 -52 C -28 -30 0 -32 12 -50 C 8 -22 -30 -18 -42 -52 Z', '#ff6b57');
    pen.shape('M -72 -30 C -96 0 -88 36 -52 44 C -40 14 -44 -20 -72 -30 Z', '#3b2b36');
    // Beak.
    const beak =
      'M 4 -130 C 52 -176 150 -158 160 -72 C 160 -56 148 -52 140 -64 C 116 -92 60 -76 10 -76 Z';
    pen.shape(beak, '#ff8a1f');
    pen.inside(beak, () => {
      pen.shape('M 0 -104 C 60 -124 120 -110 150 -50 L 0 -50 Z', '#ffd84d');
      pen.shape('M 122 -140 C 116 -110 124 -84 132 -40 L 190 -40 V -150 Z', black);
      pen.shape('M 0 -140 C 18 -120 18 -90 8 -70 L -10 -70 V -140 Z', black);
    });
    pen.circle(-20, -104, 17, '#19b5d8');
    pen.circle(-19, -104, 10.5, black);
    pen.circle(-15, -108, 3.8, '#ffffff');
    // Perch.
    pen.line('M -122 54 H 122', 11, '#7a3417');
    pen.line('M -46 48 V 56 M -30 48 V 56 M -14 48 V 56', 9, '#19b5d8');

    pen.text('Toucan', 0, 155, { font: family('shrikhand'), size: 118, color: cream, width: 396 });
    pen.text('LIME COLA', 0, 199, { font: SMALL, size: 36, color: '#ffd84d', spacing: 0.24 });
  },
};

/** Blows bubbles instead of water. */
const whale: LabelDesign = {
  shape: { halfWidth: 2.25, halfHeight: 2.7, top: 2.25, bottom: 0.4 },
  fonts: ['fredoka', 'josefin'],
  paper: '#f4fbfd',
  draw(pen) {
    const navy = '#1c4a86';
    const sky = '#cfeef7';
    const sea = '#5bbfe0';
    const edge =
      'M -209 -45 A 209 209 0 0 1 209 -45 V 230 A 24 24 0 0 1 185 254 H -185 A 24 24 0 0 1 -209 230 Z';
    pen.shape(edge, sky);
    pen.inside(edge, () => {
      pen.circle(88, -150, 46, '#ffe08a');
      const cloud = (x: number, y: number, size: number) =>
        pen.at(x, y, 0, size, () => {
          pen.shape(
            'M -46 16 A 20 20 0 0 1 -34 -18 A 28 28 0 0 1 16 -24 A 24 24 0 0 1 46 16 Z',
            '#ffffff'
          );
        });
      cloud(-128, -122, 1);
      const wave = (y: number, shift: number, height: number, color: string) => {
        let path = `M -260 300 L -260 ${y}`;
        for (let x = -260 + shift; x < 260; x += 80)
          path += ` Q ${x + 20} ${y - height} ${x + 40} ${y} T ${x + 80} ${y}`;
        pen.shape(`${path} L 300 300 Z`, color);
      };
      wave(-2, 0, 24, '#8fd8ec');

      // Tail, body, belly.
      pen.shape(
        'M 92 0 C 128 -14 134 -44 132 -66 C 108 -70 92 -88 94 -112 C 118 -112 136 -100 144 -84 C 154 -100 174 -108 194 -104 C 194 -80 176 -64 156 -62 C 160 -14 132 44 60 56 L 60 -20 Z',
        navy
      );
      pen.shape(
        'M -146 -10 C -146 -78 -88 -104 -30 -102 C 40 -100 74 -54 104 -24 C 130 0 110 58 30 62 C -70 70 -146 56 -146 -10 Z',
        navy
      );
      pen.shape(
        'M -144 8 C -112 28 -40 22 4 6 C 26 24 26 48 14 64 C -72 72 -136 56 -144 8 Z',
        '#ffffff'
      );
      pen.line('M -112 34 Q -64 44 -8 30 M -92 50 Q -54 56 -4 46', 5, '#b9dcea');
      pen.shape('M 6 18 C 44 22 62 48 58 82 C 28 82 2 56 6 18 Z', '#12376b');
      pen.circle(-84, -20, 9.5, '#ffffff');
      pen.circle(-85, -19, 6, '#0d2547');
      pen.ellipse(-60, -2, 13, 8, '#f58fa0');
      pen.line('M -132 4 Q -116 18 -98 8', 5.5, '#0d2547');
      // Spout.
      pen.line('M -36 -106 Q -36 -132 -58 -142 M -36 -106 Q -36 -134 -12 -146', 9, sea);
      for (const [x, y, r] of [
        [-68, -154, 13],
        [-36, -164, 9],
        [-2, -160, 15],
        [-48, -188, 8],
        [-14, -194, 11],
      ] as const) {
        pen.circle(x, y, r, '#ffffff');
        pen.ring(x, y, r, 4, sea);
      }
      wave(66, -30, 26, sea);
      wave(92, 10, 24, '#f4fbfd');
    });
    pen.line(edge, 6, navy);
    pen.text('little whale', 0, 164, {
      font: family('fredoka'),
      size: 82,
      spacing: 0.02,
      color: navy,
      width: 372,
    });
    pen.text('SPARKLING WATER', 0, 214, {
      font: SMALL,
      size: 33,
      color: '#2f8fbb',
      spacing: 0.12,
      width: 360,
    });
  },
};

/** The quiet one: a fox out at night, in front of the moon. */
const fox: LabelDesign = {
  shape: { halfWidth: 2.05, halfHeight: 2.85, top: 0.14, bottom: 0.14 },
  fonts: ['abril', 'josefin'],
  paper: '#2a1840',
  draw(pen) {
    const cream = '#ffeccb';
    const orange = '#f2702a';
    const night = '#2a1840';
    const frame = 'M -188 -268 H 188 V 268 H -188 Z';
    const sky = pen.c.createLinearGradient(0, -268, 0, 110);
    sky.addColorStop(0, '#241539');
    sky.addColorStop(1, '#7a2d5c');
    pen.shape('M -188 -268 H 188 V 78 H -188 Z', sky);
    pen.inside('M -188 -268 H 188 V 78 H -188 Z', () => {
      pen.circle(0, -110, 128, '#ffe3a6');
      pen.circle(-58, -168, 17, '#f8d088');
      pen.circle(70, -156, 11, '#f8d088');
      pen.circle(94, -104, 16, '#f8d088');
      for (const [x, y, r] of [
        [-150, -226, 14],
        [148, -236, 11],
        [-160, -120, 8],
        [160, -40, 10],
        [-152, -20, 11],
        [104, -250, 6],
        [-92, -252, 6],
      ] as const)
        pen.star(x, y, r, cream);
      // Hills, then the fox's shoulders and head.
      pen.shape('M -200 60 Q -110 -10 -20 50 T 200 30 V 100 H -200 Z', '#4b1f52');
      pen.shape('M -84 90 C -84 20 -50 0 0 0 C 50 0 84 20 84 90 Z', '#d4551c');
      pen.shape('M -34 90 L 0 0 L 34 90 Z', cream);
    });
    pen.both(() => {
      pen.shape('M 22 -96 L 92 -178 C 108 -140 108 -92 92 -52 Z', orange);
      pen.shape('M 48 -98 L 86 -146 C 92 -120 92 -96 82 -74 Z', night);
    });
    pen.shape(
      'M 0 -116 C 60 -116 100 -86 112 -40 C 82 -30 44 8 0 38 C -44 8 -82 -30 -112 -40 C -100 -86 -60 -116 0 -116 Z',
      orange
    );
    pen.both(() => {
      pen.shape('M 0 38 C 44 8 82 -30 112 -40 C 88 -60 42 -56 24 -30 C 16 -14 8 0 0 4 Z', cream);
      // Closed, smiling eyes.
      pen.line('M 34 -50 Q 48 -66 64 -52', 7.5, night);
    });
    pen.shape('M -17 16 Q 0 6 17 16 Q 14 34 0 40 Q -14 34 -17 16 Z', night);

    pen.shape('M -188 76 H 188 V 268 H -188 Z', cream);
    pen.text('Night Fox', 0, 150, { font: family('abril'), size: 92, color: night, width: 336 });
    pen.text('RED WINE', 0, 212, { font: SMALL, size: 37, color: '#c4431c', spacing: 0.26 });
    // A few grapes between two lines.
    pen.both(() => pen.line('M 40 240 H 140', 4, night));
    for (const [x, y] of [
      [-13, 232],
      [0, 232],
      [13, 232],
      [-6.5, 243],
      [6.5, 243],
      [0, 254],
    ] as const)
      pen.circle(x, y, 6.3, '#8d1f4a');
    pen.line(frame, 5, cream);
  },
};

/** Three heads are better than one. */
const monkeys: LabelDesign = {
  shape: { halfWidth: 2.35, halfHeight: 2.75, top: 0.3, bottom: 0.3 },
  fonts: ['pirata', 'josefin'],
  paper: '#ecd6a0',
  draw(pen) {
    const ink = '#2c1a10';
    const fur = '#8a4f24';
    const face = '#f0c088';
    const red = '#b3261e';
    pen.circle(0, -84, 150, '#e0bd74');
    pen.rays(0, -84, 150, 18, '#e8cb8a');
    // Crossed cutlasses behind.
    pen.both(() => {
      pen.line('M -120 64 Q 20 -20 128 -196', 17, '#8d9aa0');
      pen.line('M -116 58 Q 18 -24 124 -190', 5, '#dfe7e8');
      pen.line('M -112 32 L -86 74', 12, '#c98a1b');
      pen.line('M -120 64 L -146 80', 16, ink);
    });

    const monkey = (turn: number, eye: () => void) => {
      pen.both(() => {
        pen.circle(64, -4, 24, fur);
        pen.circle(64, -4, 14, face);
      });
      pen.ellipse(0, 0, 62, 58, fur);
      pen.at(turn, 0, 0, 1, () => {
        pen.both(() => pen.circle(20, -8, 25, face));
        pen.ellipse(0, 28, 42, 29, face);
        eye();
        pen.both(() => pen.ellipse(7, 17, 3.6, 2.6, ink));
      });
    };
    const eyes = () =>
      pen.both(() => {
        pen.circle(19, -8, 8.5, ink);
        pen.circle(21.5, -11, 3, '#ffffff');
      });
    pen.at(-122, -30, -0.2, 0.86, () =>
      monkey(-15, () => {
        eyes();
        // Whistling, as if it was not there.
        pen.circle(0, 38, 7, ink);
      })
    );
    pen.at(122, -30, 0.2, 0.86, () =>
      monkey(15, () => {
        eyes();
        pen.line('M -18 34 Q 0 52 18 34', 6, ink);
      })
    );
    pen.at(0, -60, 0, 1.12, () => {
      monkey(0, () => {
        pen.circle(-19, -8, 8.5, ink);
        pen.circle(-16.5, -11, 3, '#ffffff');
        pen.shape('M 4 -22 H 38 Q 38 6 21 8 Q 4 6 4 -22 Z', ink);
        pen.shape('M -24 32 Q 0 40 24 32 Q 18 54 0 54 Q -18 54 -24 32 Z', ink);
        pen.shape('M -17 34 Q 0 40 17 34 L 15 41 Q 0 45 -15 41 Z', '#ffffff');
      });
      pen.line('M -56 -36 L 60 -14', 5, ink);
      // Hat.
      pen.shape(
        'M -88 -30 C -76 -62 -52 -96 0 -98 C 52 -96 76 -62 88 -30 C 48 -52 -48 -52 -88 -30 Z',
        ink
      );
      pen.line('M -84 -34 C -48 -55 48 -55 84 -34', 5, '#e2b33c');
      pen.circle(0, -74, 12, '#fff3d6');
      pen.shape('M -7 -66 H 7 V -57 H -7 Z', '#fff3d6');
      pen.both(() => pen.circle(4.8, -74, 3.4, ink));
      pen.line('M -16 -58 L 16 -50 M 16 -58 L -16 -50', 4, '#fff3d6');
    });

    pen.shape('M -196 62 Q 0 34 196 62 L 180 100 L 196 146 Q 0 118 -196 146 L -180 100 Z', red);
    pen.line('M -178 74 Q 0 48 178 74 M -178 132 Q 0 106 178 132', 3, '#f0c35a');
    pen.text('Pirate Grog', 0, 116, { font: family('pirata'), size: 82, color: '#fff3d6', width: 318 });
    pen.text('MAY MELT', 0, 190, { font: SMALL, size: 40, color: ink, spacing: 0.16 });
    pen.text('YOUR MUG', 0, 232, { font: SMALL, size: 40, color: ink, spacing: 0.16 });
    // Splashes of what is inside.
    for (const [x, y, r] of [
      [-186, 182, 13],
      [-176, 246, 9],
      [172, -214, 20],
      [146, -234, 9],
      [184, 226, 14],
      [-178, -190, 12],
    ] as const) {
      pen.circle(x, y, r + 5, '#5b3a17');
      pen.circle(x, y, r, '#7f9420');
      pen.circle(x - r * 0.3, y - r * 0.3, r * 0.25, '#d5e08a');
    }
  },
};

/** Royalty: it makes the slime itself. */
const snail: LabelDesign = {
  shape: { halfWidth: 2.4, halfHeight: 2.65, top: 0.7, bottom: 2.4 },
  fonts: ['chango', 'josefin'],
  paper: '#4b1a94',
  draw(pen) {
    const slime = '#a6ff2b';
    const dark = '#2a0c5c';
    const shell = '#ff4f9a';
    pen.circle(0, -34, 178, '#5d25b4');
    pen.rays(0, -34, 300, 16, '#5522a6');

    // Slug trail, body and tail.
    pen.shape(
      'M -178 74 Q -150 56 -110 62 H 150 Q 184 60 190 78 Q 150 90 0 88 Q -140 92 -178 74 Z',
      '#d8ff7a'
    );
    pen.shape(
      'M -168 70 C -120 66 -96 30 -40 28 C 20 26 52 34 70 6 C 84 -20 74 -58 86 -84 C 98 -112 146 -108 154 -72 C 164 -26 150 72 96 74 Z',
      slime
    );
    pen.shape(
      'M -120 70 C -60 52 40 66 92 50 C 118 40 128 10 132 -20 C 144 20 140 72 96 74 Z',
      '#7fdc12'
    );
    // Shell.
    pen.circle(-26, -26, 76, dark);
    pen.circle(-26, -26, 70, shell);
    pen.line(
      'M 30 -24 A 54 54 0 1 1 -28 -78 A 42 42 0 0 1 12 -30 A 34 34 0 1 1 -30 -62 A 22 22 0 0 1 -8 -28 A 15 15 0 1 1 -26 -42',
      11,
      '#ffd0e4'
    );
    pen.ellipse(-64, -66, 15, 8, '#ffffff', -0.8);
    // Eyes on stalks.
    pen.line('M 104 -92 Q 88 -118 70 -134 M 138 -92 Q 152 -118 172 -130', 13, slime);
    for (const [x, y] of [
      [66, -142],
      [178, -137],
    ] as const) {
      pen.circle(x, y, 21, '#ffffff');
      pen.circle(x + 4, y + 3, 11, dark);
      pen.circle(x + 8, y - 1, 4, '#ffffff');
    }
    // Smile, tongue and cheek.
    pen.shape('M 92 -46 Q 124 -30 152 -52 Q 150 -14 122 -14 Q 98 -16 92 -46 Z', dark);
    pen.shape('M 108 -26 Q 124 -38 140 -28 Q 142 6 126 8 Q 112 6 108 -26 Z', shell);
    pen.circle(92, -60, 9, '#ffb03a');
    // Crown.
    pen.at(121, -99, 0.06, 0.86, () => {
      pen.shape('M -30 0 L -36 -40 L -16 -22 L 0 -50 L 16 -22 L 36 -40 L 30 0 Z', '#ffc928');
      pen.shape('M -30 0 L -31 -9 H 31 L 30 0 Z', '#e89a0c');
      pen.circle(0, -52, 6, shell);
    });

    pen.text('Slurp!', 0, 172, { font: family('chango'), size: 104, color: dark, width: 392 });
    pen.text('Slurp!', 0, 164, { font: family('chango'), size: 104, color: slime, width: 392 });
    pen.text('GLOWING GOO', 0, 212, {
      font: SMALL,
      size: 30,
      color: '#ffffff',
      spacing: 0.14,
      width: 236,
    });
    // Slime running down from the top.
    pen.shape(
      'M -250 -290 H 250 V -160 Q 226 -138 212 -166 V -196 Q 206 -232 176 -236 Q 120 -242 60 -238 Q 44 -238 42 -212 V -190 Q 28 -170 14 -190 V -214 Q 10 -236 -12 -236 Q -40 -236 -44 -206 V -152 Q -60 -128 -76 -152 V -210 Q -80 -232 -100 -232 Q -122 -232 -126 -204 V -178 Q -140 -158 -154 -178 V -200 Q -160 -222 -182 -216 Q -204 -206 -206 -150 Q -222 -124 -250 -150 Z',
      slime
    );
    pen.line('M -64 -196 V -160 M 24 -210 V -196 M -144 -204 V -184', 6, '#e4ff9c');
  },
};

export const LABELS = { bear, toucan, whale, fox, monkeys, snail };

export type LabelName = keyof typeof LABELS;
