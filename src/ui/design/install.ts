/**
 * Boots the visual layer before the first paint: the design tokens, the panel skin, the engraved
 * typefaces and the icon set.
 *
 * Deliberately injected from `main.ts` rather than imported as a `.css` file, because the tokens are
 * TypeScript (`ui/design/tokens.ts`) and the stylesheet is derived from them. One source, one paint:
 * a hand-written second copy of the palette is exactly the drift this repo has already paid for twice.
 *
 * Idempotent: called once per document, guarded by an id, so React's StrictMode remount cannot stack
 * a second copy of a 140 kB font block into the head.
 */
import { FONTS_CSS } from './fonts';
import { swapLegacyEmoji } from './icons';
import { chromeCss, skinCss } from './skin';
import { tokensCss } from './tokens';

const STYLE_ID = 'sovereign-design-system';

export function installSkin(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const node = doc.createElement('style');
  node.id = STYLE_ID;
  // Order matters: tokens first (they are the variables), then the fonts, then the rules that use both.
  node.textContent = `${FONTS_CSS}\n${tokensCss()}\n${skinCss()}\n${chromeCss()}`;
  doc.head.append(node);
  doc.documentElement.dataset.skin = 'sovereign';
}

/**
 * Repaint legacy emoji in a freshly rendered subtree as engraved glyphs.
 *
 * Called from the handful of places that materialise a lot of UI at once (HUD rebuild, panel render,
 * modal open). Idempotent and cheap: it only walks text nodes, and once a node holds an `<svg>` there
 * are no emoji left to find. It never mixes glyphs into a sentence — see `swapLegacyEmoji`.
 */
export function repaintIcons(root: Element): void {
  swapLegacyEmoji(root);
}
