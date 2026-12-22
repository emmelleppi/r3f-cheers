# Liquid Bottle

A cold bottle you can grab, shake and throw, simulated in real time in the browser.

**[Live demo](https://r3f-cheers.netlify.app)**

![](screenshot.jpg)

Built with [three.js](https://threejs.org) WebGPU and TSL, Vite and TypeScript.
The bottle is modelled with [Baku](https://github.com/anomalyco/baku).

## Play

- **Drag** the bottle to move and throw it. **Double tap** to stand it up, or wait: it gets up on its own.
- The four dots change the drink: beer, cola, sparkling water, red wine.
- **Draw** lets a finger write in the condensation.
- **Shake**, on phones, makes the bottle follow the real movements of the phone. iPhones ask for permission first.
- **Sound** is synthesised from the simulation. On iPhones the silent switch mutes it.

## Run

```bash
pnpm install
pnpm dev
```

`pnpm build` type-checks and writes the production build to `dist`. WebGPU is required.

| URL parameter | |
|---|---|
| `?quality=low\|medium\|high` | Particle count and resolution. The default is `high`, or `low` on touch devices |
| `?drink=beer\|cola\|water\|wine` | The drink to start with |
| `?debug` | Shows the raw liquid particles |

## How it works

- **Liquid**: ~375k APIC particles on a grid fixed to the bottle, with an incompressible pressure solve.
  The bottle's motion reaches the liquid as fictitious forces.
- **Glass and liquid** are ray traced in the fragment shader, refracting at the outer wall, inner wall and liquid surface.
- **Bubbles** grow on the glass, rise, and turn into **foam** when they burst. Shaking frees more gas.
- **Condensation**: up to 12k drops on the unrolled glass that grow, merge, run down and wipe the mist.
- **Foam** also clings to the inside of the glass, and the wet bottle leaves rings and drops on the floor.
- **Bottle**: a small rigid body solver for solids of revolution against planes.
- **Shadow and caustics**: rays shot from the light through the bottle, splatted on the floor.

To change the bottle's shape edit `assets/bottle/profile.ts`, then run `assets/bottle/build.sh` (needs Baku).
