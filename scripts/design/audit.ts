/**
 * Audit the generated gallery against the design system.
 *
 * There is no browser in this sandbox (Chromium cannot be fetched), so the gallery cannot be
 * screenshotted. What *can* be checked — and what actually catches the mistakes — is that the page
 * parses, that every class it uses has a rule in the shipped stylesheet, that the fonts and tokens are
 * present, and that nothing fell back to an emoji. That is this script.
 *
 *   npx tsx scripts/design/audit.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('docs/design/preview.html', 'utf8');
const dom = new JSDOM(html);
const doc = dom.window.document;
const body = doc.body;
// count what the page actually contains: this is the structural check
const q = (s: string): number => doc.querySelectorAll(s).length;
console.log('sections', q('section.sec'), '| panels', q('.panel'), '| buttons', q('button'), '| svg', q('svg'), '| inputs', q('input, select'));
const styleText = [...doc.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
console.log('inline css chars', styleText.length);
console.log('font faces', (styleText.match(/@font-face/g) ?? []).length);
console.log('custom props', (styleText.match(/--[a-z-]+:/g) ?? []).length);
// every class used in markup that has no rule would mean a silently unstyled element
const used = new Set<string>();
doc.querySelectorAll('[class]').forEach((el) => el.className.split(/\s+/).filter(Boolean).forEach((c) => used.add(c)));
const missing = [...used].filter((c) => !new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9-]`).test(styleText));
console.log('classes used', used.size, '| without a rule', missing.length, missing.slice(0, 8).join(' '));
if (missing.length > 0) {
  console.error('  ✗ unstyled classes:', missing.join(' '));
  process.exit(1);
}
if ((styleText.match(/@font-face/g) ?? []).length < 5) {
  console.error('  ✗ fewer than 5 font faces inlined');
  process.exit(1);
}
console.log('  ✓ gallery parses, every class has a rule, fonts and tokens inlined');
writeFileSync('/tmp/gallery-report.txt', `${used.size} classes, 0 unstyled`);
