/** Shared formatting helpers: names, icons and localized event descriptions. */
import type { Army, CourierPayload, Stance, UnitType } from '../shared/types/entities';
import type { EventLogEntry } from '../shared/types/events';
import type { Season, WeatherKind } from '../shared/types/world';
import type { ClientWorld } from '../engine/bridge/ClientWorld';
import { t, tt } from '../shared/i18n';
import type { IconName } from './design/icons';

export function armyName(a: Army): string {
  if (a.isRebel) return t('army.rebels');
  if (a.isHero) return t('army.hero', { name: a.commander.name });
  return t('army.of', { name: a.commander.name });
}

export function realmName(cw: ClientWorld, id: number): string {
  return id < 0 ? t('realm.rebels') : cw.realms.get(id)?.name ?? '?';
}

export const UNIT_ICON: Record<UnitType, string> = { spear: '🔱', infantry: '⚔', archer: '🏹', cavalry: '🐎', horseArcher: '🏇', siege: '☄' };
export const STANCE_ICON: Record<Stance, string> = { idle: '⏸', march: '➤', camp: '⛺', siege: '🏰', ambush: '🌲', patrol: '⟳', rout: '🏳', battle: '⚔', defend: '🛡', hunt: '🎯', raid: '🔥', escort: '👥' };
export const TITLE_ICON: Record<string, string> = { king: '👑', heir: '♕', marshal: '⚜', bailiff: '📜' };
export const PAYLOAD_ICON: Record<CourierPayload, IconName> = { order: 'scroll', report: 'scroll', gold: 'coin', reinforce: 'shield', tax: 'coin' };
export const WEATHER_ICON: Record<WeatherKind, string> = { clear: '☀', overcast: '☁', rain: '🌧', storm: '⛈', snow: '❄' };
export const SEASON_ICON: Record<Season, string> = { spring: '🌱', summer: '☀', autumn: '🍂', winter: '❄' };

/**
 * The colour for a courier risk dot. Returns a CSS custom property, never a literal hex: the palette
 * lives in `ui/design/tokens.ts`, and a second copy of "green" here is exactly how a theme drifts.
 */
export function riskColor(r: number): string {
  if (r < 0) return 'var(--ink-dim)';
  return r < 0.08 ? 'var(--moss)' : r < 0.2 ? 'var(--warn)' : 'var(--blood)';
}

export function describeEvent(e: EventLogEntry, geoName?: (id: number) => string): string {
  const p = e.params;
  const s = (k: string): string => String(p[k] ?? '');
  switch (e.kind) {
    case 'war': return t(p.called ? 'event.warCalled' : 'event.war', { a: s('a'), d: s('d') });
    case 'peace': return t('event.peace', { a: s('a'), d: s('d'), prov: s('prov') });
    case 'siegeStart': return t('event.siegeStart', { province: s('province') });
    case 'siegeEnd': return t(p.rebels ? 'event.siegeEndRebel' : 'event.siegeEnd', { province: s('province'), gold: s('gold') });
    case 'battle': return t(p.phase === 'start' ? 'event.battleStart' : 'event.battleWon', { a: s('a'), d: s('d'), province: s('province'), loss: s('loss') });
    case 'rout': return t('event.rout', { army: s('army'), province: s('province') });
    case 'overrun': return t('event.overrun', { army: s('army'), reason: tt(`reason.${s('reason')}`), men: s('men'), province: s('province'), fate: t(p.captured ? 'event.captured' : 'event.fled') });
    case 'conquest': return t('event.destroyed', { name: s('name') });
    case 'rebel': return t('event.rebel', { province: s('province') });
    case 'revolt': return t('event.revolt', { name: s('name') });
    case 'courier': return t('event.courier', { payload: tt(`payload.${s('payload')}`), province: s('province'), gold: s('gold') });
    case 'courierLost': return t('event.courierLost', { payload: tt(`payload.${s('payload')}`) });
    case 'caravanLost': return t('event.caravanLost', { gold: s('gold') });
    case 'invest': return t('event.invest', { building: tt(`building.${s('building')}`), level: s('level'), province: geoName ? geoName(e.province) : '' });
    case 'edict': return t(p.expired ? 'event.edictExpired' : 'event.edict', { edict: tt(`edict.${s('edict')}.name`) });
    case 'treaty': return t('event.treaty', { action: tt(`action.${s('action')}`), result: tt(`result.${s('result')}`), target: s('target') });
    case 'succession': return t(p.crisis ? 'event.successionCrisis' : 'event.succession', { old: s('old'), name: s('name') });
    case 'death': return t('event.death', { name: s('name'), age: s('age') });
    case 'coalition': return t('event.coalition', { target: s('target'), n: s('n') });
    case 'victory': return t('event.victory', { kind: tt(`victory.${s('kind')}`) });
    case 'defeat': return t('event.defeat');
    case 'court': return t('event.court', { province: s('province') });
    case 'tax': return t('event.tax', { gold: s('gold') });
    case 'offer': return t('event.offer', { from: s('from'), action: tt(`action.${s('action')}`) });
    case 'recruit': return t('event.recruit', { unit: p.unit === 'army' ? t('event.armyWord') : tt(`unit.${s('unit')}`), count: s('count'), province: s('province') });
    case 'unreachable': return t(p.reason === 'hero' ? 'event.noHero' : 'event.unreachable');
    case 'council': return t('event.council', { doctrine: tt(`doctrine.${s('doctrine')}.name`), result: tt(`result.${s('result')}`), army: s('army') });
    case 'report': return t('event.report');
    case 'season': return t('event.season', { season: tt(`season.${s('season')}`) });
    case 'divan': return t('event.divan', { province: s('province') });
    case 'migration': return t('event.migration', { from: s('from'), to: s('to') });
    case 'build': return t(p.kind === 'bridge' ? 'event.buildBridge' : 'event.buildRoad', { province: s('province') });
  }
  return e.kind;
}
