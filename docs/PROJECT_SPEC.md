# Bottiglia liquida: specifica

Sei bottiglie di vetro o PET con liquido simulato, da trascinare, lanciare e scuotere. Pagina singola, senza scroll.

## Stack & Look Lock

| | |
|---|---|
| `backend` | `three-webgpu`, **solo WebGPU**: senza, si mostra un messaggio. Il liquido usa compute e atomics |
| `shaderLanguage` | TSL |
| `assetFormat` | GLB con Meshopt, generato da Baku (`assets/bottle/build.sh`) |
| `colorPipeline` | HDR lineare → bloom a piramide → tone mapping `neutral` → sRGB → SMAA → vignettatura e dither |
| `allowedDependencies` | `three`, font `@fontsource/*` (OFL) per le etichette; in sviluppo anche `tweakpane` |
| `goldenCheckUrl` | `/?fixTime=2.5&hideUi&dpr=1&quality=high`, e `quality=low` a 585×1266 per il telefono |

I valori estetici approvati sono in `src/scenes/sceneConfig.ts` (`LOOK`, `DRINKS`): ottimizzazioni e refactor non li toccano.

## Architettura

- `src/engine/` viene dal template; aggiunte di questo progetto: `debug/Profiler.ts`, `prePasses`, `renderAgain` e
  `gpuIdle` nel backend, tempi di caricamento in `TaskQueue`.
- `src/scenes/BottleScene.ts` è l'unica scena. Un frame:
  1. fisica della bottiglia a passo fisso di 1/120 s, al massimo 4 passi;
  2. compute in un solo submit: liquido, superficie, bollicine, condensa, schiuma sul vetro, pavimento, caustiche, lettura del baricentro;
  3. interno della bottiglia tracciato in una texture (`prePasses`);
  4. scena e post.
- Ogni voce è uno *stage* (`src/scenes/bottle/stages.ts`): si può misurare e spegnere dal profiler.
- `?post` o **? → Post effects** apre il pannello opzionale per cambiare il post-processing durante la sessione.

## Livelli di qualità

Statici, scelti all'avvio in `src/scenes/bottle/quality.ts`. **Mai risoluzione adattiva.**
`low` sui touch, `medium` sui computer comuni, `high` da 12 core in su; `?quality=` forza la scelta.

| M4 Max, ms per frame | low, 585×1266 | medium, 2100×1350 | high, 2100×1350 |
|---|---|---|---|
| Raggi nell'interno | 0.39 | 1.60 | 2.84 |
| Liquido | 0.38 | 0.69 | 4.1 (due passi) |
| Scena e post | 0.36 | 0.42 | 0.43 |
| Resto | 0.14 | 0.23 | 0.6 |

Quando la bottiglia viene scossa forte `low` e `medium` passano a passi corti, al massimo due per frame: con passi lunghi il
liquido perde volume.

## Misurare su un dispositivo vero

`https://cheers.emmelleppi.me/?profile`, poi **Run test** (circa 15 secondi) e **Copy** o **Share**.
Il report contiene fps a riposo e sotto stress, costo di ogni stage, tempi di caricamento, GPU ed errori. Non viene inviato a nessuno.
**Parts** spegne i singoli stage dal vivo.

Costo di uno stage = molti submit di fila, poi si attende la coda. I timestamp della GPU non sono usati per gli stage:
con più render in coda contano due volte vertex e fragment sovrapposti.

## Rischi

- Provato su Chrome e Safari su M4 Max. Su un iPhone va a 60 fps ma la GPU usa 15.4 ms su 16.7; manca il report completo.
- Il numero di core è un indizio debole della potenza della GPU: un portatile con molti core e grafica integrata può
  ricevere `high`.
- Due esecuzioni dello stesso `fixTime` possono differire per qualche goccia di condensa: le gocce si leggono a vicenda in parallelo.
