import abril from '@fontsource/abril-fatface/files/abril-fatface-latin-400-normal.woff2?url';
import chango from '@fontsource/chango/files/chango-latin-400-normal.woff2?url';
import fredoka from '@fontsource/fredoka/files/fredoka-latin-600-normal.woff2?url';
import josefin from '@fontsource/josefin-sans/files/josefin-sans-latin-700-normal.woff2?url';
import lilita from '@fontsource/lilita-one/files/lilita-one-latin-400-normal.woff2?url';
import pirata from '@fontsource/pirata-one/files/pirata-one-latin-400-normal.woff2?url';
import shrikhand from '@fontsource/shrikhand/files/shrikhand-latin-400-normal.woff2?url';

const FILES = { abril, chango, fredoka, josefin, lilita, pirata, shrikhand };

export type FontName = keyof typeof FILES;

const loading = new Map<FontName, Promise<void>>();

/** Name of the font for a canvas. Until it has loaded the system's own is used. */
export const family = (name: FontName): string => `"Label ${name}", system-ui, sans-serif`;

function load(name: FontName): Promise<void> {
  let job = loading.get(name);
  if (!job) {
    job = new FontFace(`Label ${name}`, `url(${FILES[name]})`)
      .load()
      .then((face) => void document.fonts.add(face))
      // The label is still readable without it.
      .catch((error: unknown) => console.warn(`[label] font ${name}:`, error));
    loading.set(name, job);
  }
  return job;
}

export async function loadFonts(names: readonly FontName[]): Promise<void> {
  await Promise.all(names.map(load));
}
