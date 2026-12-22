# Liquid bottle: contesto

Demo 3D interattiva: una bottiglia di vetro con liquido che si trascina col mouse, cade, rimbalza e sciaborda.
Il piano della riscrittura, con quello che è cambiato strada facendo, è in [PLAN.md](PLAN.md).

**Stato:** riscrittura completata, su `master`. L'ultima versione React/r3f/WebGL è il commit `8240bbb`.

**Deploy:** Netlify pubblica `master` su https://r3f-cheers.netlify.app a ogni push; la build è configurata in `netlify.toml`.

**Screenshot:** l'utente segue spesso da cellulare: a fine di ogni lavorazione mostrare gli screenshot (desktop e telefono).

## Decisioni prese

- Solo three.js + WebGPU + Vite + TypeScript. Niente React, r3f, GLSL: shader e compute in TSL.
- WebGPU obbligatorio: senza, si mostra un messaggio. Nessun fallback WebGL.
- Bottiglia originale (non la sagoma Coca-Cola), tappo sempre chiuso. Stappare e versare: escluso per ora.
- Quattro bevande in `src/drinks.ts`: colori, gas, schiuma, etichetta. La birra è quella iniziale.
- Niente Rapier: pesava 1 MB per un solo corpo contro sei piani. Il corpo rigido è in `src/physics/body.ts`.
- Suoni sintetizzati, nessun file audio.
- Sfondo colorato fisso allo schermo: mette in evidenza la rifrazione.

## Comandi

`pnpm dev`, `pnpm build` (type check + build), `assets/bottle/build.sh` (rigenera `public/bottle.glb`, serve Baku).
URL: `?quality=low|medium|high`, `?drink=beer|cola|water|wine`, `?debug` (particelle grezze). In dev `window.app` espone l'app; `app.paused = true`
permette di avanzare a mano con `app.advance(1/60)` e `app.render()`, utile per test ripetibili.

## Mappa del codice

| File | Cosa fa |
|---|---|
| `assets/bottle/profile.ts` | **Unica** descrizione della forma. La usano lo script Baku, l'SDF, i collider, la condensa |
| `src/app.ts` | Mette insieme tutto; ordine di un frame in `advance` e `render` |
| `src/bottle/shape.ts` | SDF 2D (raggio, y): x = cavità, y = superficie esterna |
| `src/physics/body.ts` | Corpo rigido: contatti di una bottiglia (cerchi attorno all'asse) con dei piani |
| `src/physics/world.ts` | Pareti, trascinamento, rialzarsi da sola, moto della bottiglia come forze apparenti |
| `src/physics/pointer.ts` | Dito o mouse: prendere, doppio tocco, disegnare sulla condensa |
| `src/core/motion.ts` | Sensori del telefono → gravità. iPhone ha i segni invertiti: il segno si ricava dai primi campioni |
| `src/core/quality.ts` | Livelli e risoluzione adattiva |
| `src/audio/sound.ts` | Colpi, sciabordio, frizzare. `SoundEngine` funziona anche con `OfflineAudioContext` per le prove |
| `src/ui/controls.ts` | Pulsanti in basso |
| `src/bottle/label.ts` | Etichetta disegnata su canvas, davanti e retro |
| `src/effects/lace.ts` | Schiuma attaccata all'interno del vetro |
| `src/effects/puddle.ts` | Acqua sul pavimento: aloni, scie, schizzi |
| `src/materials/cells.ts` | Rumore cellulare in una texture 3D |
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

- **Costo nel tracciamento:** quello che sta dentro `trace` si ripete fino a 190 volte per pixel. Il rumore procedurale lì
  portava un frame a 51 ms con la schiuma: usare `cells` e mettere i calcoli pesanti dentro `If`.
- Le forze apparenti sono limitate in `setMotion`: oltre, la pressione non converge e il liquido perde volume.
- Misurare sempre anche dopo aver scosso la bottiglia, è il caso peggiore.

## Valori verificati (M4 Max, qualità alta)

- ~375k particelle, 60 fps a 2800×1800; rendering 3.5 ms a riposo, 4.3 ms con la schiuma.
- JavaScript 330 kB compresso, modello 126 kB.
- Pressione a riposo uguale a quella idrostatica (143), nessuna particella fuori dal vetro.
- Volume: 253.6 cm³ a riposo; dopo gli scossoni torna lì, più l'espansione della schiuma residua.

## Strumenti su questa macchina

- Apple M4 Max, Node 24, pnpm.
- **Baku** (Blender headless per agenti): `~/.local/bin/ba`, non è nel PATH. Verificato: 0.7.2, sessione Blender 5.3 ok.
  - È disponibile la 0.7.5 (`ba update`).
  - Usare sempre `--session <nome>`, salvare prima di chiudere, chiudere solo le proprie sessioni.
  - Riferimento: `ba guide`, `ba describe <comando>`. Script in JavaScript, Z in alto, metri.
- Versioni correnti su npm al 2026-12-22: three 0.188.0, vite 8.4.5, typescript 7.1.2.
- three 0.188 include `Storage3DTexture`, `SMAANode`, `TRAANode`, `BloomNode`, `Inspector`, `lil-gui`.
