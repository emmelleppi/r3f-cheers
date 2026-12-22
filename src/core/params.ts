/** Everything the GUI can change. Uniforms are synced from here once per frame. */
export const params = {
  liquidColor: '#e08a12',
  glassColor: '#9fd8b4',
  capColor: '#d9a520',
  bubbles: 1,
  foam: 1,
  condensation: 1,
};

export type Params = typeof params;
