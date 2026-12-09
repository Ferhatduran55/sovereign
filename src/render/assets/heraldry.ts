/**
 * Heraldry as markup (render layer) — data in, SVG out, no canvas.
 *
 * Banners and crests used to be painted pixel by pixel into a `document.createElement('canvas')` and
 * cached as textures/data URLs. `BannerDesign` is already enumerated data (`pattern`, `emblem`,
 * `border` are closed unions), so the same design can be expressed as vector shapes: the crest goes
 * straight into an `<img src>` as an inline SVG document, and the banner uses one repo image
 * (`assets/banner.png`, a neutral cloth) tinted by the material plus a vector emblem in the shader.
 *
 * Keeping this module free of image imports is deliberate: probes can import it under plain Node.
 */
import type { BannerDesign, BannerPattern } from '../../shared/types/world';

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
/** inline SVG as a data URL (no canvas, no blob lifetime to manage) */
const svgDataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const NAMED_KEYS = ['primary', 'secondary', 'emblemColor', 'pattern', 'emblem', 'border'] as const;

/** stable key of a design (owner colour is part of it, so recolouring invalidates the texture) */
export function bannerKey(b: BannerDesign, size = 1): string {
  return [...NAMED_KEYS.map((k) => String(b[k])), size].join('|');
}

function patternSvg(p: BannerPattern, w: number, h: number, fill: string): string {
  const r2 = (n: number): string => n.toFixed(2);
  switch (p) {
    case 'vertical':
      return `<rect x="${r2(w / 2)}" y="0" width="${r2(w / 2)}" height="${h}" fill="${fill}"/>`;
    case 'horizontal':
      return `<rect x="0" y="${r2(h / 2)}" width="${w}" height="${r2(h / 2)}" fill="${fill}"/>`;
    case 'quarterly':
      return `<rect x="${r2(w / 2)}" y="0" width="${r2(w / 2)}" height="${r2(h / 2)}" fill="${fill}"/><rect x="0" y="${r2(h / 2)}" width="${r2(w / 2)}" height="${r2(h / 2)}" fill="${fill}"/>`;
    case 'diagonal':
      return `<polygon points="0,0 ${w},0 ${w},${h}" fill="${fill}"/>`;
    case 'cross':
      return `<rect x="${r2(w * 0.4)}" y="0" width="${r2(w * 0.2)}" height="${h}" fill="${fill}"/><rect x="0" y="${r2(h * 0.38)}" width="${w}" height="${r2(h * 0.24)}" fill="${fill}"/>`;
    case 'saltire':
      return `<g stroke="${fill}" stroke-width="${r2(Math.max(4, Math.min(w, h) * 0.16))}"><line x1="0" y1="0" x2="${w}" y2="${h}"/><line x1="${w}" y1="0" x2="0" y2="${h}"/></g>`;
    case 'chevron':
      return `<polygon points="0,${h} ${r2(w / 2)},${r2(h * 0.38)} ${w},${h}" fill="${fill}"/>`;
    case 'fimbriated': {
      const m = Math.min(w, h) * 0.18;
      return `<rect x="${r2(m)}" y="${r2(m)}" width="${r2(w - m * 2)}" height="${r2(h - m * 2)}" fill="${fill}"/>`;
    }
    default:
      return '';
  }
}

/** the twelve emblems, as vector paths in a [-1, 1] box */
function emblemSvg(emblem: number, size: number, color: string): string {
  const c = size / 2;
  const r = size * 0.27;
  const s = (n: number): number => n * r;
  const p = (n: number): number => c + n * r;
  const e = ((emblem % 12) + 12) % 12;
  switch (e) {
    case 0: {
      let out = `<circle cx="${c}" cy="${c}" r="${s(0.55)}" fill="${color}"/>`;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        out += `<circle cx="${p(Math.cos(a) * 0.75)}" cy="${p(Math.sin(a) * 0.75)}" r="${s(0.2)}" fill="${color}"/>`;
      }
      return out;
    }
    case 1: // star
      return `<polygon points="${p(0)},${p(0.7)} ${p(-1)},${p(-0.2)} ${p(-0.4)},${p(-0.1)} ${p(0)},${p(-0.8)} ${p(0.4)},${p(-0.1)} ${p(1)},${p(-0.2)}" fill="${color}"/>`;
    case 2: // crescent
      return `<path d="M ${p(0)} ${p(-0.8)} A ${s(0.8)} ${s(0.8)} 0 1 0 ${p(0)} ${p(0.8)} A ${s(0.62)} ${s(0.62)} 0 1 1 ${p(0)} ${p(-0.8)} Z" fill="${color}"/>`;
    case 3: // shield
      return `<polygon points="${p(-0.8)},${p(-0.8)} ${p(-0.3)},${p(-0.2)} ${p(0.3)},${p(-0.2)} ${p(0.8)},${p(-0.8)} ${p(0.7)},${p(0.2)} ${p(0)},${p(0.9)} ${p(-0.7)},${p(0.2)}" fill="${color}"/>`;
    case 4: // tower
      return `<rect x="${p(-0.6)}" y="${p(-0.2)}" width="${s(1.2)}" height="${s(1)}" fill="${color}"/>` +
        [0, 1, 2].map((i) => `<rect x="${p(-0.6) + i * s(0.5)}" y="${p(-0.7)}" width="${s(0.2)}" height="${s(0.5)}" fill="${color}"/>`).join('');
    case 5: { // sun
      const pts: string[] = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
        const rr = i % 2 ? 0.4 : 1;
        pts.push(`${p(Math.cos(a) * rr)},${p(Math.sin(a) * rr)}`);
      }
      return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
    }
    case 6: // waves
      return [0, 1, 2].map((k) => {
        let d = `M ${p(-1)} ${p(k * 0.5 - 0.5)}`;
        for (let x = 0; x <= 16; x++) {
          const xr = (x / 16) * 2 - 1;
          d += ` L ${p(xr)} ${p((Math.sin(xr * Math.PI * 2) * 0.2) + k * 0.5 - 0.5)}`;
        }
        return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${Math.max(1, r * 0.14)}"/>`;
      }).join('');
    case 7: { // sun rays
      let out = `<circle cx="${c}" cy="${c}" r="${s(0.5)}" fill="${color}"/>`;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        out += `<line x1="${p(Math.cos(a) * 0.65)}" y1="${p(Math.sin(a) * 0.65)}" x2="${p(Math.cos(a))}" y2="${p(Math.sin(a))}" stroke="${color}" stroke-width="${Math.max(1, r * 0.14)}"/>`;
      }
      return out;
    }
    case 8: // crown
      return `<polygon points="${p(-0.8)},${p(0.5)} ${p(-0.85)},${p(-0.35)} ${p(-0.35)},${p(0.05)} ${p(0)},${p(-0.65)} ${p(0.35)},${p(0.05)} ${p(0.85)},${p(-0.35)} ${p(0.8)},${p(0.5)}" fill="${color}"/>`;
    case 9: // crossed swords
      return [-1, 1].map((sg) => `<g transform="rotate(${sg * 41} ${c} ${c})"><rect x="${p(-0.09)}" y="${p(-0.85)}" width="${s(0.18)}" height="${s(1.45)}" fill="${color}"/><rect x="${p(-0.36)}" y="${p(0.28)}" width="${s(0.72)}" height="${s(0.14)}" fill="${color}"/></g>`).join('');
    case 10: // coiled serpent
      return `<path d="M ${p(0.65)} ${p(-0.2)} A ${s(0.65)} ${s(0.65)} 0 1 0 ${p(-0.2)} ${p(0.65)}" fill="none" stroke="${color}" stroke-width="${Math.max(1, r * 0.3)}"/><polygon points="${p(0.45)},${p(-0.55)} ${p(0.9)},${p(-0.75)} ${p(0.7)},${p(-0.2)}" fill="${color}"/>`;
    default: // sacred tree
      return `<rect x="${p(-0.12)}" y="${p(0.1)}" width="${s(0.24)}" height="${s(0.75)}" fill="${color}"/>` +
        `<circle cx="${c}" cy="${p(-0.25)}" r="${s(0.48)}" fill="${color}"/><circle cx="${p(-0.38)}" cy="${c}" r="${s(0.32)}" fill="${color}"/><circle cx="${p(0.38)}" cy="${c}" r="${s(0.32)}" fill="${color}"/>`;
  }
}

function shieldPath(size: number): string {
  const s = size;
  return `M ${s * 0.08} ${s * 0.06} L ${s * 0.92} ${s * 0.06} L ${s * 0.92} ${s * 0.55} Q ${s * 0.92} ${s * 0.88} ${s * 0.5} ${s * 0.96} Q ${s * 0.08} ${s * 0.88} ${s * 0.08} ${s * 0.55} Z`;
}

/** heraldic crest as an SVG document (used by the HUD / menus / map counters as an <img> src) */
export function crestSvg(b: BannerDesign, size = 64): string {
  const border =
    b.border === 'none'
      ? ''
      : `<path d="${shieldPath(size)}" fill="none" stroke="${b.border === 'checkered' ? hex(b.secondary) : '#f3e7c4'}" stroke-width="${size * (b.border === 'ornate' ? 0.08 : 0.055)}"${b.border === 'checkered' ? ` stroke-dasharray="${size * 0.08} ${size * 0.08}"` : ''}/>` +
        (b.border === 'ornate' ? `<path d="${shieldPath(size)}" fill="none" stroke="#3a2810" stroke-width="${size * 0.025}"/>` : '');
  const clip = shieldPath(size);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs><clipPath id="s"><path d="${clip}"/></clipPath></defs>` +
    `<g clip-path="url(#s)"><rect width="${size}" height="${size}" fill="${hex(b.primary)}"/>${patternSvg(b.pattern, size, size, hex(b.secondary))}` +
    `${emblemSvg(b.emblem, size, hex(b.emblemColor))}</g>` +
    `${border}</svg>`
  );
}

/** data URL for `<img src>`; memoised because the HUD rebuilds crests on every selection */
const crestCache = new Map<string, string>();
export function crestDataUrl(colorOrDesign: number | BannerDesign, emblem = 0, size = 64): string {
  const b = normBanner(colorOrDesign, emblem);
  const key = `${bannerKey(b, size)}`;
  const hit = crestCache.get(key);
  if (hit) return hit;
  const url = svgDataUrl(crestSvg(b, size));
  crestCache.set(key, url);
  return url;
}

/** SVG of a waving banner field (one shared texture: owner colour comes from the material) */
export function bannerSvg(b: BannerDesign, w = 128, h = 80): string {
  const border =
    b.border === 'none'
      ? ''
      : `<rect x="3" y="3" width="${w - 6}" height="${h - 6}" fill="none" stroke="${b.border === 'checkered' ? hex(b.secondary) : '#f3e7c4'}" stroke-width="${b.border === 'ornate' ? 8 : 5}"${b.border === 'checkered' ? ' stroke-dasharray="10 8"' : ''}/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="${w}" height="${h}" fill="${hex(b.primary)}"/>${patternSvg(b.pattern, w, h, hex(b.secondary))}` +
    `${emblemSvg(b.emblem, Math.min(w, h) * 1.15, hex(b.emblemColor))}` +
    `${border}</svg>`
  );
}

export function normBanner(colorOrDesign: number | BannerDesign, emblem = 0): BannerDesign {
  if (typeof colorOrDesign === 'number') {
    return { primary: colorOrDesign, secondary: colorOrDesign, emblemColor: 0xf3e7c4, pattern: 'solid', emblem, border: 'plain' };
  }
  return colorOrDesign;
}

