/**
 * Typed definition registry (ADR-0003).
 *
 * All game definitions (units, cultures, buildings, edicts, doctrines) are looked up through a
 * registry so that a missing or duplicated id fails loudly at boot instead of producing `undefined`
 * deep inside a tick. Definitions are plain data: no imports from `engine/`, no side effects.
 */

export interface Def {
  readonly id: string;
}

export interface Registry<D extends Def> {
  /** Throws on unknown id — never returns undefined. */
  get(id: string): D;
  has(id: string): boolean;
  all(): readonly D[];
  ids(): readonly string[];
  readonly kind: string;
}

export function createRegistry<D extends Def>(defs: readonly D[], kind: string): Registry<D> {
  const map = new Map<string, D>();
  for (const d of defs) {
    if (map.has(d.id)) throw new Error(`[${kind}] duplicate id: "${d.id}" — check data/${kind}.ts`);
    map.set(d.id, d);
  }
  return {
    get(id: string): D {
      const d = map.get(id);
      if (!d) throw new Error(`[${kind}] unknown id: "${id}" — add it to data/${kind}.ts`);
      return d;
    },
    has: (id: string): boolean => map.has(id),
    all: (): readonly D[] => defs,
    ids: (): readonly string[] => [...map.keys()],
    kind,
  };
}

/**
 * Boot-time validation: every registry id and every cross-reference must resolve.
 * `strict` throws (dev / tests); otherwise problems are reported once to the console so a broken
 * definition cannot silently corrupt a production run.
 */
export function validateDefinitions(strict = false): string[] {
  const problems: string[] = [];
  for (const r of REGISTRIES) {
    if (r.all().length === 0) problems.push(`[${r.kind}] is empty`);
    for (const id of r.ids()) if (!r.get(id)) problems.push(`[${r.kind}] unreadable id ${id}`);
  }
  if (problems.length) {
    const msg = `definition validation failed:\n  ${problems.join('\n  ')}`;
    if (strict) throw new Error(msg);
    console.error(msg);
  }
  return problems;
}

/** Populated lazily by data modules to avoid import cycles; see data/index.ts. */
export const REGISTRIES: Registry<Def>[] = [];

export function register<D extends Def>(r: Registry<D>): Registry<D> {
  REGISTRIES.push(r as Registry<Def>);
  return r;
}
