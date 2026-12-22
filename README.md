# Liquid Bottle

A cold bottle of beer you can grab, shake and throw, simulated in real time in the browser.

**[Live demo](https://r3f-cheers.netlify.app)**

![](screenshot.jpg)

Built with [three.js](https://threejs.org) WebGPU and TSL, [Rapier](https://rapier.rs), Vite and TypeScript.
The bottle is modelled with [Baku](https://github.com/anomalyco/baku).

## Run

```bash
pnpm install
pnpm dev
```

`pnpm build` type-checks and writes the production build to `dist`. WebGPU is required.

| URL parameter | |
|---|---|
| `?quality=low\|medium\|high` | Particle count and resolution. The default is `high`, or `low` on touch devices |
| `?debug` | Shows the raw liquid particles |

## How it works

- **Liquid**: ~375k APIC particles on a grid fixed to the bottle, with an incompressible pressure solve.
  The bottle's motion reaches the liquid as fictitious forces.
- **Glass and liquid** are ray traced in the fragment shader, refracting at the outer wall, inner wall and liquid surface.
- **Bubbles** grow on the glass, rise, and turn into **foam** when they burst. Shaking frees more gas.
- **Condensation**: up to 12k drops on the unrolled glass that grow, merge, run down and wipe the mist.
- **Shadow and caustics**: rays shot from the light through the bottle, splatted on the floor.

To change the bottle's shape edit `assets/bottle/profile.ts`, then run `assets/bottle/build.sh` (needs Baku).
