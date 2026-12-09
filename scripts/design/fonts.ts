/**
 * Font files the plate rasteriser loads.
 *
 * resvg does not honour an inline `@font-face` (verified: the text renders in the fallback face with a
 * data URL and vanishes entirely with `loadSystemFonts: false`), so the plates hand it the same woff2
 * files the bundle inlines. One set of letterforms for the game, the gallery and the documentation.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..', 'node_modules', '@fontsource');

export const RESVG_FONTS: string[] = [
  'eb-garamond/files/eb-garamond-latin-400-normal.woff2',
  'eb-garamond/files/eb-garamond-latin-400-italic.woff2',
  'eb-garamond/files/eb-garamond-latin-600-normal.woff2',
  'cinzel/files/cinzel-latin-400-normal.woff2',
  'cinzel/files/cinzel-latin-600-normal.woff2',
]
  .map((f) => join(root, f))
  .filter((f) => existsSync(f));

if (RESVG_FONTS.length < 5) {
  // A missing face would silently rasterise the plates in a fallback and make the documentation lie
  // about the typography. Fail loudly, the same rule AGENTS.md §6 sets for runtime assets.
  throw new Error(`design plates: ${5 - RESVG_FONTS.length} of 5 font files missing — run npm ci`);
}
