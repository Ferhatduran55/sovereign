/** Reactive, strictly-typed localization engine. All UI text resolves through t(key, params). */
import { en } from './locales/en';
import type { TKey } from './locales/en';
import { tr } from './locales/tr';
import type { LangCode } from '../shared/types/config';

export type { TKey };
export type Params = Record<string, string | number>;

const dictionaries: Record<LangCode, Record<TKey, string>> = { en, tr };
let current: LangCode = 'en';
const listeners = new Set<() => void>();

export function getLanguage(): LangCode {
  return current;
}

export function setLanguage(lang: LangCode): void {
  if (lang === current) return;
  current = lang;
  document.documentElement.lang = lang;
  listeners.forEach((fn) => fn());
}

export function onLanguageChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key: TKey, params?: Params): string {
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

/** Runtime check helper for keys composed dynamically from data (e.g. server-sent event kinds). */
export function hasKey(key: string): key is TKey {
  return key in en;
}

/** Translate a dynamically composed key (falls back to the key itself when missing). */
export function tt(key: string, params?: Params): string {
  return hasKey(key) ? t(key, params) : key;
}

/** Resolve an element tree's [data-i18n], [data-i18n-title], [data-i18n-ph] attributes. */
export function applyI18n(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n ?? '';
    if (hasKey(k)) el.textContent = t(k);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const k = el.dataset.i18nTitle ?? '';
    if (hasKey(k)) el.title = t(k);
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => {
    const k = el.dataset.i18nPh ?? '';
    if (hasKey(k)) el.placeholder = t(k);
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
  return `${dom} ${t(MONTH_KEYS[monthIdx]!)} ${startYear + yearOffset}`;
}
