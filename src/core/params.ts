import { DRINKS, askedDrink, type DrinkName } from '../drinks';

const drink = askedDrink();
const { liquidColor, glassColor, capColor } = DRINKS[drink];

/** Everything the interface can change. Uniforms are synced from here once per frame. */
export const params = {
  drink: drink as DrinkName,
  liquidColor: liquidColor as string,
  glassColor: glassColor as string,
  capColor: capColor as string,
  /** Relative to the drink's own. */
  bubbles: 1,
  foam: 1,
  condensation: 1,
  label: true,
};
