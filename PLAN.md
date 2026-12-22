# Piano: bottiglia liquida in WebGPU

**Completato e superato**: lo stato attuale è in `docs/PROJECT_SPEC.md`. Questo resta come storia. Differenze rispetto al piano:

- Al posto del multigrid, una correzione esatta per strati orizzontali: basta per la colonna alta e costa molto meno.
- L'SDF non si esporta da Baku: script e app condividono il profilo in `assets/bottle/profile.ts`.
- Luci di studio procedurali invece di un HDRI.
- Rapier sostituito da un corpo rigido scritto apposta.
- Il livello basso usa ~123k particelle, non ~70k.
- Non provato su GPU integrate né su telefoni veri, solo in formato telefono su M4 Max.

## Scelte tecniche

### Fluido: APIC/FLIP su GPU, nel sistema di riferimento della bottiglia

La griglia è solidale alla bottiglia e la avvolge stretta. Il moto della bottiglia entra come forze apparenti
(gravità ruotata, accelerazione, Coriolis, centrifuga). Così le pareti sono ferme rispetto alla griglia: l'SDF si calcola
una volta sola, niente celle sprecate e niente perdite quando la bottiglia si muove veloce.

- Griglia 40×136×40, cella 0.16 cm (~218k celle). Liquido: ~70k celle, ~290k particelle a 4 per cella.
- Passo: particelle → griglia, forze, pressione, griglia → particelle, collisione con l'SDF interno.
- Pressione: red-black Gauss-Seidel con partenza dalla soluzione precedente; multigrid se non converge abbastanza.
- Correzione di densità, per non perdere volume nel tempo.

**Perché non MLS-MPM**, che è nell'esempio ufficiale di three: è debolmente comprimibile. In una colonna alta ~15 cm con
la gravità attuale (100), tenere la compressione al 5% richiede ~45 sottopassi per frame; altrimenti il fondo si schiaccia
e il livello "respira". Una vera proiezione di pressione ne chiede 2-3. È più codice, ma da fermo il liquido sta fermo.

### Corpo rigido: Rapier

Collider convesso ricavato dalla sagoma, vincolo del mouse sul punto afferrato, passo fisso con interpolazione.
Il liquido restituisce alla bottiglia il baricentro spostato (lettura asincrona, 1-2 frame di ritardo).

### Resa del liquido: raymarching del level set

Dalle particelle si ricava una texture 3D con la distanza dalla superficie, intersecata con l'SDF interno. Lo screen-space
fluid rendering mostrerebbe i grumi delle particelle contro il vetro, che è proprio dove si guarda. Col raymarching il
bordo contro il vetro è esatto, e assorbimento e schiuma si integrano lungo il raggio.

### Bollicine, schiuma, condensa

- **Bollicine:** nascono da punti fissi sulla parete interna e sul fondo, in catenelle. Crescono salendo, seguono la velocità
  del fluido, arrivano in superficie e scoppiano o alimentano la schiuma. Scuotere la bottiglia ne fa nascere molte di più.
- **Schiuma:** densità 3D trasportata dal fluido, alimentata da bolle e turbolenza. Galleggia, drena, si dissolve,
  lascia residui sul vetro. Grana cellulare in superficie.
- **Condensa:** simulata sulla superficie esterna, nello spazio UV del vetro. Appannamento fine più gocce che crescono, si
  fondono, superano la soglia critica e colano lasciando una scia pulita che poi si riappanna. Più forte sotto il livello
  del liquido. La gravità segue l'orientamento della bottiglia; gli scossoni staccano gocce.

## Fasi

Ogni fase finisce con qualcosa che gira nel browser, verificato con screenshot, e un commit.

1. **Base.** Vite + TS strict, `WebGPURenderer`, scena, luci, sfondo, pavimento, GUI, messaggio senza WebGPU.
   Rimozione di React e dipendenze.
   *Fatto quando:* `build` e type check passano, la vecchia bottiglia si vede in WebGPU.
2. **Bottiglia (Baku).** Script riproducibile in `assets/bottle/`. Vetro con parete esterna e interna vere, fondo concavo,
   filettatura/labbro, tappo a corona leggero, etichetta opzionale, UV cilindriche pulite per la condensa.
   Export GLB + mesh interna chiusa → SDF.
   *Fatto quando:* mesh chiuse, spessore verificato in sezione, render da più angoli, meno di ~40k triangoli in tutto.
3. **Corpo rigido.** Rapier, trascinamento, pavimento e pareti.
   *Fatto quando:* si afferra, si lancia, cade e si ferma senza tremare.
4. **Fluido.** Solver, forze apparenti, vista di debug a particelle.
   *Fatto quando:* da fermo il livello è piatto e il volume resta entro il 2% dopo 60 s di scossoni; nessuna particella fuori.
5. **Vetro e liquido.** Raymarching, rifrazione attraverso le due pareti, assorbimento, menisco, HDRI, ombra colorata
   e caustiche.
   *Rischio maggiore per la resa:* è la fase con più iterazioni visive.
6. **Bollicine e schiuma.**
7. **Condensa e gocce.**
8. **Rifinitura.** Post (antialiasing, bloom leggero, vignette), livelli di qualità, profiling, README, pulizia dei file vecchi.
   *Fatto quando:* 60 fps su M4 Max a qualità alta; livello basso (~70k particelle) per GPU integrate.

## Struttura

```
assets/bottle/     script Baku e .blend sorgente
public/            glb, SDF, HDRI, sfondo
src/
  main.ts          avvio e loop
  core/            renderer, input, GUI, qualità
  physics/         Rapier e trascinamento
  fluid/           griglia, solver, level set
  effects/         bollicine, schiuma, condensa
  materials/       vetro, liquido, tappo, pavimento (TSL)
```

## Rischi

| Rischio | Rimedio |
|---|---|
| Pressione che non converge nella colonna alta | multigrid |
| Collo stretto: ~12 celle di diametro | cella più fine, o griglia non uniforme in altezza |
| Rifrazione vetro + liquido + bolle costosa | raymarching a mezza risoluzione con ricostruzione temporale |
| Lancio violento: accelerazioni enormi nel fluido | limite all'accelerazione apparente, più sottopassi |

## Fuori dal piano, possibile dopo

Stappare la bottiglia con schizzo di schiuma, versare il liquido, ghiaccio, audio.
Versare richiede un secondo dominio di simulazione fuori dalla bottiglia.
