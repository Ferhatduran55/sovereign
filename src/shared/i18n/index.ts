/** Reactive, strictly-typed localization engine. All UI text resolves through t(key, params). */
import { en } from './locales/en';
import type { TKey } from './locales/en';
import { tr } from './locales/tr';
import type { LangCode } from '../types/config';

export type { TKey };
export type Params = Record<string, string | number>;

/**
 * The parameter names a key's text actually contains.
 *
 * `'edict.timed'` is `'{d} days'`, so `ParamsFor<'edict.timed'>` is `{ d: number | string }`.
 * `'app.title'` has no braces, so it is `never`.
 *
 * This is what stops the two silent failures: calling a parameterised key with nothing (the player
 * sees a literal `{d}`) and calling a plain key with parameters (they are ignored, so the caller
 * believes it changed something).
 */
type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;

export type ParamsFor<K extends TKey> =
  Placeholders<(typeof en)[K]> extends never
    ? never
    : { [P in Placeholders<(typeof en)[K]>]: string | number };

/** Keys whose text carries no placeholders — safe to pass around and resolve without parameters. */
export type PlainKey = { [K in TKey]: [ParamsFor<K>] extends [never] ? K : never }[TKey];

/** `[]` for a plain key, `[params]` for a parameterised one — the rest-parameter tuple. */
export type ArgsFor<K extends TKey> = [ParamsFor<K>] extends [never] ? [] : [params: ParamsFor<K>];

const dictionaries: Record<LangCode, Record<TKey, string>> = { en, tr };
let current: LangCode = 'en';
const listeners = new Set<() => void>();

export function getLanguage(): LangCode {
  return current;
}

export function setLanguage(lang: LangCode): void {
  if (lang === current) return;
  current = lang;
  listeners.forEach((fn) => fn());
}

export function onLanguageChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Resolve a key. A parameterised key cannot be called without its parameters, and a plain key
 * cannot be called with them — see `ArgsFor`. `tt()` remains the unchecked path for keys composed at
 * runtime from data (event kinds, unit ids).
 */
function resolve(key: TKey, params?: Params): string {
  const dict = dictionaries[current];
  let s: string = dict[key] ?? dictionaries.en[key] ?? key;
  if (params) {
    s = s.replace(/\{(\w+)\}/g, (_m, name: string) => {
      const v = params[name];
      return v === undefined ? `{${name}}` : String(v);
    });
  }
  return s;
}

/** Typed entry point: the parameter shape is derived from the key's own text. */
export function t<K extends TKey>(key: K, ...args: ArgsFor<K>): string {
  return resolve(key, args[0] as Params | undefined);
}

/**
 * The parameters declared by a key, at runtime.
 *
 * The type system knows the placeholders; a lint or a probe needs them as data. Deriving both from
 * the same source string means they cannot disagree.
 */
export function paramsOf(key: TKey): string[] {
  return [...en[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
}

/** True when the key's text contains at least one `{placeholder}`. */
export function isParameterised(key: TKey): boolean {
  return /\{\w+\}/.test(en[key]);
}

/** Runtime check helper for keys composed dynamically from data (e.g. server-sent event kinds). */
export function hasKey(key: string): key is TKey {
  return key in en;
}

/** Translate a dynamically composed key (falls back to the key itself when missing). */
export function tt(key: string, params?: Params): string {
  return hasKey(key) ? resolve(key, params) : key;
}

/** Resolve an element tree's [data-i18n], [data-i18n-title], [data-i18n-ph] attributes. */
export function applyI18n(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n ?? '';
    if (hasKey(k)) el.textContent = resolve(k);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const k = el.dataset.i18nTitle ?? '';
    if (hasKey(k)) el.title = resolve(k);
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => {
    const k = el.dataset.i18nPh ?? '';
    if (hasKey(k)) el.placeholder = resolve(k);
  });
}

const MONTH_KEYS: TKey[] = [
  'month.0', 'month.1', 'month.2', 'month.3', 'month.4', 'month.5',
  'month.6', 'month.7', 'month.8', 'month.9', 'month.10', 'month.11',
];

/** Format an in-game date from a day index (day 0 = 1 March of START_YEAR). */
export function formatDate(day: number, startYear: number): string {
  const d = Math.floor(day);
  const monthIdx = Math.floor((d % 360) / 30);
  const dom = (d % 30) + 1;
  const yearOffset = Math.floor((d + 0) / 360) + (monthIdx >= 10 ? 1 : 0);
  return `${dom} ${resolve(MONTH_KEYS[monthIdx]!)} ${startYear + yearOffset}`;
}
