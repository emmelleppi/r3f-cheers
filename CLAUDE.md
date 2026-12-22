# Liquid bottle: contesto

Demo 3D interattiva: una bottiglia di vetro con liquido che si trascina col mouse, cade, rimbalza e sciaborda.
Il piano della riscrittura è in [PLAN.md](PLAN.md).

**Stato:** il codice nel repo è ancora la versione vecchia (React + r3f + WebGL). La riscrittura non è iniziata.
Aggiornare questo file alla fine di ogni fase.

## Decisioni prese

- Via React, r3f, drei, cannon, leva, postprocessing. Solo three.js + WebGPU + Vite + TypeScript.
- Shader e compute in TSL (`three/webgpu`, `three/tsl`), niente GLSL.
- WebGPU obbligatorio: senza, si mostra un messaggio. Nessun fallback WebGL (servono compute e atomics).
- Bottiglia nuova modellata con Baku.
- Effetti richiesti: liquido simulato, bollicine, schiuma, condensa, gocce di condensa.

## Versione attuale

Avvio: `pnpm install && pnpm start` (react-scripts 5, three 0.150). Ci sono sia `pnpm-lock.yaml` sia `yarn.lock`.

| File | Cosa fa |
|---|---|
| `src/App.js` | Canvas, camera (z=60, fov 30), mondo cannon (gravità -100), piani invisibili ai bordi del viewport |
| `src/Bottle.js` | Tutto il resto: uniform, GUI, luce e shadow map, corpo rigido, wobble, ordine dei pass |
| `src/mouse.js` | Trascinamento: sfera cinematica + vincolo punto-punto con pivot a y=10 (il collo) |
| `src/Background.js` | `bg.jpg` a tutto schermo, sfumato verso il bianco in basso |
| `src/use-postprocessing.js` | SMAA + vignette (il bloom è creato ma non usato) |
| `src/materials/*.js` | GLSL di vetro, liquido, tappo, pavimento, più simplex noise 4D |

### Come funziona oggi

- **Il liquido non è simulato.** È una mesh chiusa tagliata da un piano (`discard` sopra il livello), inclinato da due
  valori `u_wobbleX/Z` ricavati da velocità lineare e angolare. La superficie superiore è finta: sono le facce posteriori
  con la normale forzata verso l'alto.
- **Schiuma e bolle** sono noise. `u_impulse` cresce a ogni rimbalzo verticale e decade di 0.99 per frame
  (quindi dipende dal framerate).
- **Condensa:** solo noise che perturba la normale del vetro (`u_frozenFactor`), statica.
- **Rifrazione** in screen space: prima di vetro e liquido si copia il render target e si campiona la copia.
  Ordine: tappo, vetro (retro), liquido, vetro (fronte), tappo.
- **Ombre colorate:** la shadow map impacchetta vetro/liquido/tappo in R/G/B e l'opacità in A (negativa);
  il pavimento la legge e tinge l'ombra. `caustic.jpg` finge le caustiche.
- **IBL:** `specular2.png` (atlante RGBM con i livelli di roughness), `diffuse2.png`, `lut.png`.

### Difetti da non portarsi dietro

- Il vetro è una superficie sola, senza parete interna: spessore e rifrazione sono finti.
- Il collider è un cilindro (r 2.5/3, h 20), non segue la sagoma.
- `getLowestPoint` scorre tutti i vertici in JS a ogni frame.
- Velocità angolare: un ramo usa `cos(angle)` dove serve `sin(angle)`.
- `index.html` e `manifest.json` puntano a icone che non esistono.

## Misure utili

- 1 unità ≈ 1 cm: la bottiglia è alta 20.7 e ha raggio massimo 3.05. Y in alto.
- Pavimento a y=-12.
- `bottle.glb`: `Bottle Cap` (25.6k triangoli, troppi), `Coca Liquid`, `Coca Outside` (3.2k), `Label` (mai usata).
  Nessun materiale o texture. La sagoma è quella della bottiglia Coca-Cola.

## Strumenti su questa macchina

- Apple M4 Max, Node 24, pnpm.
- **Baku** (Blender headless per agenti): `~/.local/bin/ba`, non è nel PATH. Verificato: 0.7.2, sessione Blender 5.3 ok.
  - È disponibile la 0.7.5 (`ba update`).
  - Usare sempre `--session <nome>`, salvare prima di chiudere, chiudere solo le proprie sessioni.
  - Riferimento: `ba guide`, `ba describe <comando>`. Script in JavaScript, Z in alto, metri.
- Versioni correnti su npm al 2026-12-22: three 0.188.0, vite 8.4.5, typescript 7.1.2, @dimforge/rapier3d-compat 0.21.0.
- three 0.188 include `Storage3DTexture`, `SMAANode`, `TRAANode`, `BloomNode`, `Inspector`, `lil-gui`.
