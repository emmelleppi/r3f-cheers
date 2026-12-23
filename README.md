# Cheers!

An interactive liquid simulation by Marco Ludovico Perego, built with Three.js.

**[Live demo](https://cheers.emmelleppi.me)**

![](screenshot.jpg)

Built with [three.js](https://threejs.org) WebGPU and TSL, Vite and TypeScript.
Each drink has its own bottle modelled with [Baku](https://github.com/anomalyco/baku).
Beer and cola come in glass with steel crown caps. Sparkling water and Slurm use ribbed PET
with plastic screw caps. Red wine and Pirate Grog have glass bottles sealed with natural cork.

## Play

- **Drag** the bottle to move and throw it. **Double tap** to stand it up, or wait: it gets up on its own.
- The six illustrated caps change the drink: beer, cola, sparkling water, red wine, and two that do not exist: a pirate grog that
  fumes and eats its own label, and a glowing slime.
- **Shake**, on phones, makes the bottle follow the real movements of the phone. iPhones ask for permission first.
- **Sound** is synthesised from the simulation. On iPhone, turn Sound off and back on to request media playback in silent mode where supported.
- [**Post effects**](https://cheers.emmelleppi.me/?post) opens a live editor. **Bypass** previews the scene without post-processing.
  **Reset** restores the original settings. Edits last until you reload.

## Run

```bash
pnpm install
pnpm dev
```

`pnpm build` type-checks and writes the production build to `dist`. WebGPU is required.
`pnpm test`, `pnpm golden` and `pnpm smoke:release` check the code, the pixels and the built page.
`pnpm og:update` uses Chrome with WebGPU to render the six bottles for the social preview and export the PNG icons from `public/favicon.svg`.

| URL parameter | |
|---|---|
| `?quality=low\|medium\|high` | Particle count and resolution. Chosen once at startup: `low` on touch devices, `medium` or `high` on computers |
| `?drink=beer\|cola\|water\|wine\|grog\|slurm` | The drink to start with. Older `slurp` links still work |
| `?post` | Open the post-processing controls at startup |
| `?profile` | Measures what every part of the frame costs on this device, and writes a report to copy or share. Nothing is sent |
| `?stats` | Frame rate, CPU and GPU times |
| `?debug` | Tweakpane panel, only with `pnpm dev`. Add `&particles` to see the raw liquid |

## How it works

- **Liquid**: up to ~375k APIC particles on a grid fixed to the bottle, with an incompressible pressure solve.
  The bottle's motion reaches the liquid as fictitious forces.
- **Glass, PET and liquid** are ray traced in the fragment shader, refracting at the outer wall, inner wall and liquid surface.
- **Slurm** carries a bright dye with the simulated flow. A slow upward drift keeps it moving at rest.
- **Post-processing**: pyramid bloom, Neutral tone mapping, sRGB conversion, SMAA, vignette and dithering.
- **Bubbles** grow on the glass, rise, and turn into **foam** when they burst. Shaking frees more gas.
- **Condensation**: up to 12k drops on the unrolled glass that grow, merge, run down and wipe the mist.
- **Foam** also clings to the inside of the glass, and the wet bottle leaves rings and drops on the floor.
- **Bottle**: a small rigid body solver for solids of revolution against planes.
- **Shadow and caustics**: rays shot from the light through the bottle, splatted on the floor.

To change the bottle shape edit `assets/bottle/profile.ts`, then run `assets/bottle/build.sh` (needs Baku).
Pass drink names to rebuild just those bottles, e.g. `assets/bottle/build.sh wine grog`.
The app loads the selected GLB on demand. A worker uses the same profile to prepare the distance field,
the open grid cells and a fresh pour with the same particle count as the beer.
