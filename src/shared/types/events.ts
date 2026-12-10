/** Event log for alerts and the end-game timelapse. */

export type EventKind =
  | 'war'
  | 'peace'
  | 'siegeStart'
  | 'siegeEnd'
  | 'siegeLift'
  | 'battle'
  | 'rout'
  | 'overrun'
  | 'conquest'
  | 'rebel'
  | 'courier'
  | 'courierLost'
  | 'caravanLost'
  | 'invest'
  | 'edict'
  | 'treaty'
  | 'succession'
  | 'death'
  | 'coalition'
  | 'victory'
  | 'defeat'
  | 'court'
  | 'tax'
  | 'taxSent'
  | 'offer'
  | 'recruit'
  | 'unreachable'
  | 'council'
  | 'report'
  | 'season'
  | 'revolt'
  | 'divan'
  | 'migration'
  | 'build';

export type Severity = 'info' | 'good' | 'warn' | 'bad';

export interface EventLogEntry {
  id: number;
  tick: number;
  kind: EventKind;
  realm: number;
  other: number;
  province: number;
  severity: Severity;
  params: Record<string, string | number>;
}

export interface TimelapseFrame {
  tick: number;
  /** one char per province: owner id + 65, '@' = none */
  owners: string;
}

export interface VictoryState {
  kind: 'sovereignty' | 'conquest' | 'throne' | 'endless' | 'defeat' | 'score' | 'draw';
  winner: number;
  tick: number;
  /** Public members credited for a pooled score victory; omitted by single-player outcomes. */
  participants?: number[];
}
