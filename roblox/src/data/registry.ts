/**
 * Typed definition registry.
 *
 * Every game definition (units, cultures, buildings, edicts, doctrines) is
 * looked up through a registry so that a missing or duplicated id fails loudly
 * at boot instead of producing `undefined` deep inside a tick. Definitions are
 * plain data: no imports from the simulation, no side effects.
 *
 * The browser build gets `undefined` back from a bad lookup and relies on the
 * non-null assertion to hide the type hole. Luau has no such hole: a missing key
 * is just `nil`, and arithmetic on it throws three systems later with no clue
 * where the id came from. So the port makes the failure early and names the id.
 */

export interface Def {
  readonly id: string;
}

export class Registry<D extends Def> {
  readonly kind: string;
  private readonly map = new Map<string, D>();
  private readonly order: Array<D> = [];

  constructor(defs: ReadonlyArray<D>, kind: string) {
    this.kind = kind;
    for (const d of defs) {
      if (this.map.has(d.id)) {
        error(`[${this.kind}] duplicate id: "${d.id}" - check data/${this.kind}`);
      }
      this.map.set(d.id, d);
      this.order.push(d);
    }
  }

  /** Throws on unknown id; never returns undefined. */
  get(id: string): D {
    const d = this.map.get(id);
    if (d === undefined) error(`[${this.kind}] unknown id: "${id}" - add it to data/${this.kind}`);
    return d;
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  all(): ReadonlyArray<D> {
    return this.order;
  }

  ids(): Array<string> {
    const out: Array<string> = [];
    for (const d of this.order) out.push(d.id);
    return out;
  }

  count(): number {
    return this.order.size();
  }
}

/** Registries in boot order, so a validation pass can report all of them. */
export const REGISTRIES: Array<Registry<Def>> = [];

export function register<D extends Def>(r: Registry<D>): Registry<D> {
  REGISTRIES.push(r as unknown as Registry<Def>);
  return r;
}

/**
 * Boot-time validation: every registry has entries, and every entry resolves.
 * Returns the problems instead of throwing so a test can assert the list is
 * empty; the boot path calls `assertDefinitions` which does throw.
 */
export function validateDefinitions(): Array<string> {
  const problems: Array<string> = [];
  for (const r of REGISTRIES) {
    if (r.count() === 0) problems.push(`[${r.kind}] is empty`);
    for (const id of r.ids()) {
      if (!r.has(id)) problems.push(`[${r.kind}] unreadable id ${id}`);
    }
  }
  return problems;
}

export function assertDefinitions(): void {
  const problems = validateDefinitions();
  if (problems.size() > 0) {
    error("definition validation failed:\n  " + problems.join("\n  "));
  }
}
