import { askedDrink, DRINKS, type DrinkName } from '@scenes/sceneConfig';

const drink = askedDrink();
const { liquidColor, glassColor, capColor } = DRINKS[drink];

/** Everything the interface can change. Uniforms follow it once per frame. */
export const state = {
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
