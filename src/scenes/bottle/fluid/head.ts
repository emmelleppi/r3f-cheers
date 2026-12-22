import { type Drink, LOOK } from '@scenes/sceneConfig';
import { SEEDED_FOAM } from './grid';

/** Shaking keeps the foam alive while the gas it frees is above this, 0..1. */
const LIVELY = 0.15;
/** Fastest the head can grow on its own and be eaten away, 1/s. */
const FEED = 6;
const COLLAPSE = 5;

/** Differences in the share of foam that nobody can see. */
const SETTLED = 0.003;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Share of the liquid in a head made of that many centimetres of it. */
const share = (cm: number) => (SEEDED_FOAM * cm) / LOOK.level;

/**
 * The life of the head of foam. Shaking and pouring raise it, then it shrinks to a thin film.
 * The particles only know what is around them, so the total is steered from here: left alone,
 * dense foam would feed itself until the whole bottle is froth, or never go away.
 */
export class FoamHead {
  /** Share of the liquid that should be foam now. */
  target = 0;
  /** Inputs of the solver. `room`: 1 while shaking can make more. `feed`, `collapse`: 1/s. */
  room = 1;
  feed = 0;
  collapse = 0;

  /** Whether it is down to its final film, and will not change until someone shakes the bottle. */
  settled = false;

  pour(drink: Drink): void {
    this.target = share(drink.head);
  }

  /** `foam` is the measured share of foam, `fizz` how much gas shaking has freed. */
  update(dt: number, foam: number, fizz: number, drink: Drink): void {
    const film = share(drink.film);
    if (fizz > LIVELY) this.target = Math.max(this.target, foam);
    else this.target = film + (this.target - film) * Math.exp(-dt / drink.foamLife);

    this.settled = this.target - film < SETTLED && foam < Math.max(this.target * 1.3, 5e-4);

    const ratio = foam / Math.max(this.target, 1e-4);
    const excess = clamp01((ratio - 1) * 3);
    this.room = clamp01(2 - (2 * foam) / drink.foamLimit) * (1 - excess);
    this.feed = drink.head > 0 ? FEED * clamp01(1 - ratio) : 0;
    this.collapse = COLLAPSE * excess;
  }
}
