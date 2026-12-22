# Liquid bottle: contesto

Demo 3D interattiva: una bottiglia di vetro con liquido che si trascina col mouse, cade, rimbalza e sciaborda.
Il piano della riscrittura, con quello che è cambiato strada facendo, è in [PLAN.md](PLAN.md).

**Stato:** riscrittura completata, su `master`. L'ultima versione React/r3f/WebGL è il commit `8240bbb`.

**Deploy:** Netlify pubblica `master` su https://r3f-cheers.netlify.app a ogni push; la build è configurata in `netlify.toml`.

**Screenshot:** l'utente segue spesso da cellulare: a fine di ogni lavorazione mostrare gli screenshot (desktop e telefono).

## Decisioni prese

- Solo three.js + WebGPU + Vite + TypeScript. Niente React, r3f, GLSL: shader e compute in TSL.
- WebGPU obbligatorio: senza, si mostra un messaggio. Nessun fallback WebGL.
- Bottiglia originale (non la sagoma Coca-Cola), vetro verde chiaro, liquido ambrato, tappo sempre chiuso.
- Sfondo colorato fisso allo schermo: mette in evidenza la rifrazione.

## Comandi

`pnpm dev`, `pnpm build` (type check + build), `assets/bottle/build.sh` (rigenera `public/bottle.glb`, serve Baku).
URL: `?quality=low|medium|high`, `?debug` (particelle grezze). In dev `window.app` espone l'app; `app.paused = true`
permette di avanzare a mano con `app.advance(1/60)` e `app.render()`, utile per test ripetibili.

## Mappa del codice

| File | Cosa fa |
|---|---|
| `assets/bottle/profile.ts` | **Unica** descrizione della forma. La usano lo script Baku, l'SDF, i collider, la condensa |
| `src/app.ts` | Mette insieme tutto; ordine di un frame in `advance` e `render` |
| `src/bottle/shape.ts` | SDF 2D (raggio, y): x = cavità, y = superficie esterna |
| `src/physics/world.ts` | Rapier, trascinamento, moto della bottiglia come forze apparenti |
| `src/fluid/grid.ts` | Griglia solidale alla bottiglia, frazioni aperte delle celle, semina particelle |
| `src/fluid/solver.ts` | APIC + pressione, trasporto e decadimento della schiuma |
| `src/fluid/surface.ts` | Texture 3D liscia (riempimento, schiuma) per il rendering |
| `src/fluid/probe.ts` | Baricentro e volume del liquido riletti dalla CPU |
| `src/effects/bubbles.ts` | Bollicine; `grid` dice a ogni cella quale bolla contiene |
| `src/effects/condensation.ts` | Gocce e appannamento sulla superficie srotolata |
| `src/effects/caustics.ts` | Ombra e caustiche: raggi dalla luce attraverso la bottiglia |
| `src/materials/trace.ts` | Tracciamento del raggio attraverso vetro, liquido, aria, bolle, schiuma |
| `src/materials/glass.ts` | Superficie esterna: riflessi, gocce, appannamento sopra l'interno tracciato |
| `src/scene/studio.ts` | Luci dello studio, procedurali; direzione della luce principale |

## Cose da sapere prima di toccare

- 1 unità = 1 cm, y in alto, base della bottiglia a y=0. La gravità è 250, non 981: sembra più naturale a schermo.
- Il liquido vive nel sistema della bottiglia. Passo fisso 1/120 s, al massimo 4 passi per frame.
- **TSL è pigro:** un'espressione viene scritta dove si usa, non dove si dichiara. Se dopo si modifica un suo ingrediente
  serve `.toVar()`. Ha già causato un bug nella divergenza.
- Cicli annidati: usare `Loop(a, b, ({ i, j }) => …)`. Due `Loop` separati con `i` si coprono a vicenda.
- `toReadOnly()` modifica il nodo originale: per leggere un buffer in un materiale crearne una vista con `storage(...)`.
- Le celle contro il vetro hanno poche particelle: il riempimento è mediato coi vicini (`measure`), altrimenti sembrano
  aria e nascono getti lungo le pareti.
- La pressione converge grazie alla correzione per strati orizzontali (`sumLayers`/`solveLayers`/`applyLayers`).
  Senza, il livello "respira" per secondi.
- Le particelle ammassate vengono disperse a caso, altrimenti nello stesso angolo restano sovrapposte per sempre.

## Valori verificati (M4 Max, qualità alta)

- ~375k particelle; circa 6 ms per frame a 2800×1800, 60 fps.
- Pressione a riposo uguale a quella idrostatica (143), nessuna particella fuori dal vetro.
- Volume: 253.6 cm³ a riposo; dopo gli scossoni torna lì, più l'espansione della schiuma residua.

## Strumenti su questa macchina

- Apple M4 Max, Node 24, pnpm.
- **Baku** (Blender headless per agenti): `~/.local/bin/ba`, non è nel PATH. Verificato: 0.7.2, sessione Blender 5.3 ok.
  - È disponibile la 0.7.5 (`ba update`).
  - Usare sempre `--session <nome>`, salvare prima di chiudere, chiudere solo le proprie sessioni.
  - Riferimento: `ba guide`, `ba describe <comando>`. Script in JavaScript, Z in alto, metri.
- Versioni correnti su npm al 2026-12-22: three 0.188.0, vite 8.4.5, typescript 7.1.2, @dimforge/rapier3d-compat 0.21.0.
- three 0.188 include `Storage3DTexture`, `SMAANode`, `TRAANode`, `BloomNode`, `Inspector`, `lil-gui`.
