# Liquid bottle: contesto

Demo 3D interattiva: una bottiglia di vetro o PET con liquido che si trascina col mouse, cade, rimbalza e sciaborda.
Specifica, livelli di qualità e profilazione: [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md). Leggerla per prima.
Il piano della prima riscrittura è in [PLAN.md](PLAN.md), storico.

**Regole:** il progetto segue `../emmelleppi-template` (repo privato): valgono il suo `AGENTS.md` e `docs/context/`.
Questo repo è pubblico: il motore può starci, quei documenti no.

**Stato:** riscrittura completata, su `master`. L'ultima versione React/r3f/WebGL è il commit `8240bbb`.

**Deploy:** Netlify pubblica `master` su https://cheers.emmelleppi.me a ogni push (risponde anche il vecchio
r3f-cheers.netlify.app); la build è configurata in `netlify.toml`.

**Screenshot:** l'utente segue spesso da cellulare: a fine di ogni lavorazione mostrare gli screenshot (desktop e telefono).

## Decisioni prese

- Solo three.js + WebGPU + Vite + TypeScript. Niente React, r3f, GLSL: shader e compute in TSL.
- WebGPU obbligatorio: senza, si mostra un messaggio. Nessun fallback WebGL.
- Risoluzione e qualità statiche, scelte all'avvio. Niente materiali PBR o luci di three, niente `mx_noise` nei fragment.
- Birra e cola in vetro con corona metallica, acqua e Slurm in PET con tappo a vite in plastica,
  vino e Grog in vetro con solo sughero. Tappo sempre chiuso. Condensa solo su birra, cola e acqua.
- Sei bevande in `src/scenes/sceneConfig.ts`: colori, gas, schiuma, etichetta. La birra è quella iniziale. Quattro vere e due di
  fantasia: Pirate Grog (omaggio a Monkey Island: fumi, sfrigolio, etichetta corrosa) e Slurm (omaggio a Futurama, grafica originale).
  Quello che solo loro fanno sta in `magic`, spento nelle altre.
- Niente Rapier: pesava 1 MB per un solo corpo contro sei piani. Il corpo rigido è in `physics/body.ts`.
- Etichette in inglese: Honey Bear (orso dorato), Toucan (lime), Little Whale (onde argentate),
  Night Fox (volpe e luna in rame), Pirate Grog (brindisi in pixel art), Slurm (scritta rosa su schizzo lime).
  Pochi testi e grandi: sul telefono l'etichetta è larga circa 90 px. Lo stesso disegno genera colore e finiture:
  R lamina, G vernice, R+G iridescenza, B rilievo. La texture delle finiture è lineare a metà risoluzione.
- Vino: opaco, lo sfondo non deve passare, e niente condensa (un rosso non si serve freddo). `body` in `sceneConfig.ts` è il colore
  proprio del liquido, per quelli densi o torbidi: somma luce a ogni passo, quasi gratis.
- Caricamento: mascotte SVG in `index.html`, animazioni e logo in `src/styles/intro.css`, avanzamento in `src/main.ts`.
  Ogni bevanda ha il proprio tappo illustrato e il nome per il selettore in `ui/caps.ts`.
- Suoni sintetizzati, nessun file audio.
- Sfondo colorato fisso allo schermo: mette in evidenza la rifrazione.

## Comandi

`pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm test`, `pnpm golden` (confronto al pixel, desktop e telefono), `pnpm smoke:release`,
`pnpm bench`, `pnpm og:update`. `assets/bottle/build.sh` rigenera `public/bottle*.glb` con Baku, anche per singola bevanda (`assets/bottle/build.sh wine`).

URL in produzione: `?post`, `?profile`, `?stats`, `?quality=low|medium|high`, `?drink=beer|cola|water|wine|grog|slurm`, `?dpr`, `?scale`.
Solo in sviluppo: `?debug` (Tweakpane), `?debug&particles` (particelle grezze), `?fixTime`, `?hideUi`.
In sviluppo `window.engine` e `window.bottle`: `engine.stopLoop()` e poi `engine.step(1/60)` avanzano a mano.

## Mappa del codice

`src/engine` viene dal template. La scena è in `src/scenes/BottleScene.ts`, il resto in `src/scenes/bottle/` (alias `@bottle`):

| File | Cosa fa |
|---|---|
| `assets/bottle/profile.ts` | **Unica** descrizione della forma. La usano lo script Baku, l'SDF, i collider, la condensa |
| `quality.ts` | Livelli statici, letti da tutti i moduli |
| `stages.ts` | Gruppi di passi che il profiler misura e spegne |
| `state.ts` | Valori modificabili da pulsanti e Tweakpane |
| `shape.ts`, `fluid/field.ts` | SDF 2D (raggio, y): x = cavità, y = superficie esterna |
| `physics/body.ts` | Corpo rigido: contatti di una bottiglia (cerchi attorno all'asse) con dei piani |
| `physics/world.ts` | Pareti, trascinamento, rialzarsi da sola, moto della bottiglia come forze apparenti |
| `physics/pointer.ts` | Dito o mouse: trascinare, lanciare, doppio tocco per rialzare |
| `physics/phone.ts` | Sensori del telefono → gravità. iPhone ha i segni invertiti: il segno si ricava dai primi campioni |
| `audio/sound.ts` | Colpi, sciabordio, frizzare, su `engine.audio` |
| `ui/controls.ts`, `ui/controls.css`, `ui/caps.ts` | Comandi audio e movimento, selettore delle bevande |
| `ui/credits.ts`, `ui/credits.css`, `ui/LiquidLettering.ts` | Firma reattiva di Marco e link social. Tracciati in `assets/MarcoLudovicoPerego.json` |
| `ui/signature.worker.ts`, `ui/GlossyPrint.ts` | Rilievo e riflessi di plastica lucida sulla firma, ridisegnati solo quando si deforma |
| `ui/post.ts`, `ui/post.css` | Pannello di post-processing caricato solo con `?post` |
| `label/designs.ts`, `label/grog.ts`, `label/slurm.ts` | Le etichette: forma, font, disegno (unità 0.1 mm, origine al centro, y in basso) |
| `label/label.ts` | Etichetta incollata: canvas → texture, sagoma, davanti e retro |
| `label/pen.ts`, `label/fonts.ts` | Disegno, inchiostri e finiture, font scaricati da noi |
| `fluid/grid.ts`, `fluid/fill.ts` | Griglia solidale alla bottiglia, frazioni aperte delle celle, semina particelle nel worker `fill.worker.ts` |
| `fluid/solver.ts` | APIC + pressione, trasporto e decadimento della schiuma |
| `fluid/head.ts` | Vita della testa di schiuma: cresce scuotendo, poi si riassorbe |
| `fluid/rest.ts` | Bottiglia ferma: smorza le increspature, poi il liquido dorme (nessun passo di simulazione) |
| `fluid/surface.ts` | Texture 3D per il rendering (riempimento, schiuma, colorante della Slurm trasportato dal flusso) |
| `fluid/probe.ts` | Baricentro e volume del liquido riletti dalla CPU |
| `effects/bubbles.ts` | Bollicine; `grid` dice a ogni cella quale bolla contiene |
| `effects/condensation.ts` | Gocce e appannamento sulla superficie srotolata |
| `effects/lace.ts` | Schiuma attaccata all'interno del vetro |
| `effects/puddle.ts` | Acqua sul pavimento: aloni, scie, schizzi |
| `effects/caustics.ts` | Ombra e caustiche: raggi dalla luce attraverso la bottiglia |
| `materials/noise.ts` | Rumore precalcolato in texture |
| `materials/wear.ts` | Micrograffi sul corpo della bottiglia |
| `materials/trace.ts` | Tracciamento del raggio attraverso vetro, liquido, aria, bolle, schiuma |
| `materials/glass.ts` | Superficie esterna: riflessi, gocce, appannamento sopra l'interno tracciato |
| `materials/cap.ts` | Tappo |
| `studio/studio.ts` | Luci dello studio, procedurali; direzione della luce principale |

## Cose da sapere prima di toccare

- 1 unità = 1 cm, y in alto, base della bottiglia a y=0. La gravità è 250, non 981: sembra più naturale a schermo.
- Il liquido vive nel sistema della bottiglia. La bottiglia ha passo fisso 1/120 s, al massimo 4 per frame;
  il liquido ne accorpa alcuni secondo il livello (`physicsPerStep`), con il moto mediato (`MotionAverage`).
- **TSL è pigro:** un'espressione viene scritta dove si usa, non dove si dichiara. Se dopo si modifica un suo ingrediente
  serve `.toVar()`. Ha già causato un bug nella divergenza.
- Cicli annidati: usare `Loop(a, b, ({ i, j }) => …)`. Due `Loop` separati con `i` si coprono a vicenda.
- `toReadOnly()` modifica il nodo originale: per leggere un buffer in un materiale crearne una vista con `storage(...)`.
- Le celle contro il vetro hanno poche particelle: il riempimento è mediato coi vicini (`measure`), altrimenti sembrano
  aria e nascono getti lungo le pareti.
- La pressione converge grazie alla correzione per strati orizzontali (`sumLayers`/`solveLayers`/`applyLayers`).
  Senza, il livello "respira" per secondi.
- Le particelle ammassate vengono disperse a caso, altrimenti nello stesso angolo restano sovrapposte per sempre.

- **Costo nel tracciamento:** quello che sta dentro `trace` si ripete fino a 190 volte per pixel (50 su `low`). Il rumore procedurale lì
  portava un frame a 51 ms con la schiuma: usare `cells` e `smoothNoise` e mettere i calcoli pesanti dentro `If`.
- **Schiuma:** `fluid/head.ts` decide quanta deve essercene e il solver insegue (`foamRoom`, `foamFeed`, `foamCollapse`). Senza,
  si alimenta da sola: in qualità alta l'intera bottiglia diventa spuma per sempre. Provare i cambi su tutti i livelli, scuotendo
  e poi aspettando 30 s: deve riassorbirsi fino a un velo.
- Schiuma: crema opaca sulla birra, grana fine e poco contrastata su cola e Grog (0,32 e 0,38 mm).
  Non disegnare bolle una per una: per essere visibili sarebbero enormi. Una sola lettura di rumore per passo.
- **Riposo:** dopo 1.5 s senza spinte cresce lo smorzamento, dopo 7 s il liquido non viene più simulato, se la schiuma è al velo.
  Ogni nuova causa di movimento deve passare da `Rest`, o non lo sveglia. A riposo il vino deve essere immobile al pixel.
- Le particelle che stanno per atterrare trovano liquido fermo a metà passo: senza la correzione in `gridToParticles` restano
  appese accumulando velocità, e la superficie trema per sempre.
- Bollicine a riposo: `restless` in `sceneConfig.ts` è la quota di catenelle attive; scuotendo si attivano tutte.
- Le forze apparenti sono limitate in `setMotion`: oltre, la pressione non converge e il liquido perde volume.
- Niente calcoli pesanti all'avvio in JavaScript: l'SDF della sagoma bloccava la pagina 0.7 s su M4 Max.
- Ogni risorsa GPU va registrata nel `Disposer`. Ogni nuovo gruppo di passi va in uno stage, o il profiler non lo vede.
- Misurare sempre anche dopo aver scosso la bottiglia, è il caso peggiore.

## Valori verificati (M4 Max)

- Costo di ogni livello nella tabella di `docs/PROJECT_SPEC.md`; pronta in 1.0 s in formato telefono.
- iPhone dell'utente (Chrome iOS): 60 fps, GPU 15.4 ms su 16.7 disponibili. Margine minimo: ogni aggiunta su `low` va compensata.
- Modelli caricati su richiesta (circa 70–160 kB ciascuno). Profiler in un file a parte, scaricato solo con `?profile`.
- Volume a riposo senza schiuma: 254.9 cm³ `high`, 244 `low`; con la birra appena versata circa 275 e 265.

## Strumenti su questa macchina

- Apple M4 Max, Node 24, pnpm.
- **Baku** (Blender headless per agenti): `~/.local/bin/ba`, non è nel PATH. Verificato: 0.7.2, sessione Blender 5.3 ok.
  - È disponibile la 0.7.5 (`ba update`).
  - Usare sempre `--session <nome>`, salvare prima di chiudere, chiudere solo le proprie sessioni.
  - Riferimento: `ba guide`, `ba describe <comando>`. Script in JavaScript, Z in alto, metri.
- Versioni correnti su npm al 2026-12-22: three 0.188.0, vite 8.4.5, typescript 7.1.2.
- three 0.188 include `Storage3DTexture`, `SMAANode`, `TRAANode`, `BloomNode`, `Inspector`, `lil-gui`.
