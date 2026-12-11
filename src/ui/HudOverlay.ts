/** EU4/AoH3-style HUD: dynasty & treasury bar, time/speed/map-mode cluster, minimap, alerts, ledger, courier tracker and event log drawers. */
import { COURIER_PAYLOADS, ORDER_KINDS, UNIT_TYPES } from '../shared/types/entities';
import type { CourierPayload, CourierTask, OrderKind, RouteMode, UnitType } from '../shared/types/entities';
import type { EventKind, EventLogEntry } from '../shared/types/events';
import { SEASONS, START_YEAR, WEATHER_GRID, WORLD_SIZE } from '../shared/types/world';
import { BUILDING_IDS as BUILDINGS } from '../data/buildings';
import type { BuildingId, Realm, Season } from '../shared/types/world';
import { formatDate, onLanguageChange, t, tt } from '../shared/i18n';
import { crestDataUrl } from '../render/assets/AssetFactory';
import { armyTotal } from '../engine/combat/ArmyTemplate';
import { buildingCost } from '../engine/sim/EconomySystem';
import { MAP_MODES } from '../render/scene/TerrainShader';
import type { MapMode } from '../render/scene/TerrainShader';
import { fmtNum, clamp } from '../shared/util/math';
import { taxCityForProvince } from '../shared/util/tax';
import { bar, button, clear, div, el, field, hex, interactionGuard, select, span } from './dom';
import { statValue, iconButton, glyphNode, closeButton, glyphButton, glyph } from './design/chrome';
import { CANVAS } from './design/tokens';
import { bound } from './i18n-bindings';
import { repaintIcons } from './design/install';
import { icon } from './design/icons';
import type { IconName } from './design/icons';
import type { GameApi } from './GameApi';
import type { ClientWorld } from '../engine/bridge/ClientWorld';
import { PAYLOAD_ICON, SEASON_ICON, STANCE_ICON, TITLE_ICON, armyName, describeEvent, riskColor } from './format';

type Drawer = 'ledger' | 'couriers' | 'log' | null;
type LogCategory = 'all' | 'military' | 'diplomacy' | 'economy' | 'couriers' | 'settlements' | 'court' | 'other';
type LogKindFilter = EventKind | 'all';

const LOG_EVENT_KINDS: readonly EventKind[] = [
  'war', 'peace', 'siegeStart', 'siegeEnd', 'siegeLift', 'battle', 'rout', 'overrun', 'conquest', 'rebel',
  'courier', 'courierLost', 'caravanLost', 'invest', 'edict', 'treaty', 'succession', 'death', 'coalition',
  'victory', 'defeat', 'court', 'tax', 'taxSent', 'offer', 'recruit', 'unreachable', 'council', 'report',
  'season', 'revolt', 'divan', 'migration', 'build',
];
const LOG_CATEGORY_KINDS: Record<Exclude<LogCategory, 'all'>, readonly EventKind[]> = {
  military: ['war', 'battle', 'siegeStart', 'siegeEnd', 'siegeLift', 'rout', 'overrun', 'rebel', 'revolt', 'conquest', 'victory', 'defeat'],
  diplomacy: ['war', 'peace', 'treaty', 'coalition', 'offer'],
  economy: ['tax', 'taxSent', 'invest', 'edict', 'recruit'],
  couriers: ['courier', 'courierLost', 'caravanLost', 'report'],
  settlements: ['conquest', 'rebel', 'revolt', 'migration', 'build'],
  court: ['succession', 'death', 'court', 'divan', 'season'],
  other: ['unreachable', 'council'],
};

function logKindLabel(kind: EventKind): string {
  return tt(`log.kind.${kind}`);
}

export class HudOverlay {
  readonly root: HTMLElement;
  private topLeft = div('hud-topleft panel mobile-parchment');
  private topRight = div('hud-topright');
  private clusterBox = div('hud-cluster panel mobile-parchment');
  private drawerBox = div('drawer panel mobile-parchment hidden');
  private toasts = div('toasts');
  private tierBox = div('tier-badge');
  private mini = el('canvas', 'minimap');
  private miniWrap = div('minimap-wrap panel mobile-parchment');
  private busy: () => boolean = () => false;
  private drawer: Drawer = null;
  private mode: MapMode = 'terrain';
  private lastClusterSpeed = -1;
  private miniBase: ImageData | null = null;
  private miniShade: Float32Array | null = null;
  private miniOwnersVersion = -1;
  private lastMini = 0;
  private logRead = 0;
  private logCategory: LogCategory = 'all';
  private logKind: LogKindFilter = 'all';
  private sendForm = { kind: 'gold' as CourierPayload, from: -1, to: -1, gold: 100, armyId: -1, order: 'defend' as OrderKind, invest: '' as BuildingId | '', mode: 'fastest' as RouteMode };
  private bundleForm = { to: -1, mode: 'fastest' as RouteMode, taskKind: 'recruit' as 'recruit' | 'raiseArmy' | 'collectTax' | 'holdCourt' | 'governor' | 'invest', unit: 'spear' as UnitType, count: 100, building: 'market' as BuildingId };
  private bundleTasks: CourierTask[] = [];

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('hud hidden');
    this.busy = interactionGuard(this.root);
    this.mini.width = 220;
    this.mini.height = 220;
    this.miniWrap.append(this.mini);
    this.topRight.append(this.clusterBox, this.miniWrap);
    this.root.append(this.topLeft, this.topRight, this.drawerBox, this.toasts, this.tierBox);
    parent.append(this.root);
    const pick = (e: MouseEvent): void => {
      const r = this.mini.getBoundingClientRect();
      api.focusOn(((e.clientX - r.left) / r.width) * WORLD_SIZE, ((e.clientY - r.top) / r.height) * WORLD_SIZE);
    };
    let down = false;
    this.mini.addEventListener('mousedown', (e) => {
      down = true;
      pick(e);
    });
    window.addEventListener('mouseup', () => (down = false));
    this.mini.addEventListener('mousemove', (e) => {
      if (down) pick(e);
    });
    onLanguageChange(() => {
      this.update(true);
      this.renderDrawer();
    });
    // Phase 2.5: the time/speed cluster and the drawer used to be rewritten from `patch()` on every
    // 4 Hz tick because `update()` only knew "something changed". These two slices are independent of
    // the ledger/army data, so binding them to the store takes them off the hot path entirely.
    api.ui.select((st) => st.speed, () => this.patchCluster());
    api.ui.select((st) => st.day, () => this.patchCluster());
    api.ui.select((st) => st.paused, () => this.patchCluster());
    api.ui.select((st) => st.drawer, (d) => this.renderDrawer(d));
    api.ui.select((st) => st.mapMode, (m) => {
      if (m !== this.mode) {
        this.mode = m;
        this.patchCluster();
      }
    });
  }

  /**
   * Update only the date / pause glyph / mode buttons. Everything here is idempotent: text and
   * classes are written only when they differ, so a 4 Hz call costs nothing when nothing moved.
   */
  private patchCluster(): void {
    const st = this.api.ui.get();
    const cw = this.api.cw;
    const set = (node: Element | null | undefined, value: string): void => {
      if (node && node.textContent !== value) node.textContent = value;
    };
    const doy = Math.floor(cw.tick / 10) % 360;
    const season: Season = SEASONS[Math.floor(doy / 90)]!;
    set(this.nodes.date?.querySelector('.d'), formatDate(st.day, START_YEAR));
    set(this.nodes.date?.querySelector('.season'), SEASON_ICON[season]);
    const pauseBtn = this.nodes.speed?.querySelector<HTMLButtonElement>('.desktop-pause');
    if (pauseBtn) {
      // Swap the desktop pause/play glyph only when the state changes.
      const want = st.paused ? 'play' : 'pause';
      if (pauseBtn.dataset.glyph !== want) {
        pauseBtn.dataset.glyph = want;
        clear(pauseBtn);
        pauseBtn.append(icon(want, { size: 12 }));
      }
      pauseBtn.classList.toggle('active', st.paused);
    }
    const play = this.clusterBox.querySelector<HTMLButtonElement>('.transport-play');
    const pause = this.clusterBox.querySelector<HTMLButtonElement>('.transport-pause');
    const fast = this.clusterBox.querySelector<HTMLButtonElement>('.transport-fast');
    if (play) {
      play.classList.toggle('active', !st.paused);
      play.setAttribute('aria-pressed', String(!st.paused));
      play.disabled = this.api.guestView();
    }
    if (pause) {
      pause.classList.toggle('active', st.paused);
      pause.setAttribute('aria-pressed', String(st.paused));
      pause.disabled = this.api.guestView();
    }
    if (fast) fast.disabled = this.api.guestView() || st.speed >= 5;
    if (st.speed !== this.lastClusterSpeed) {
      this.clusterBox.classList.toggle('speed-expanded', st.speed > 3);
      this.lastClusterSpeed = st.speed;
    }
    this.clusterBox.querySelectorAll<HTMLButtonElement>('.speed .sbtn[data-speed]').forEach((b) => {
      const selected = Number(b.dataset.speed) === st.speed;
      b.classList.toggle('active', selected && !st.paused);
      b.classList.toggle('cur', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    const speedMore = this.clusterBox.querySelector<HTMLButtonElement>('.speed-more');
    speedMore?.setAttribute('aria-expanded', String(this.clusterBox.classList.contains('speed-expanded')));
    if (this.nodes.modes) [...this.nodes.modes.children].forEach((b, i) => b.classList.toggle('active', MAP_MODES[i] === st.mapMode));
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.update(true);
  }
  hide(): void {
    this.root.classList.add('hidden');
  }

  setTier(tier: string): void {
    this.tierBox.textContent = tt(`tier.${tier}`);
  }

  unreadNotificationCount(): number {
    const cw = this.api.cw;
    return cw.events.filter((e) => e.id > this.logRead && (e.realm === cw.playerRealm || e.other === cw.playerRealm) &&
      (e.kind === 'courier' || e.kind === 'report' || e.kind === 'battle' || e.kind === 'siegeEnd')).length;
  }

  showMinimap(): void {
    this.miniWrap.classList.remove('hidden');
  }

  toast(text: string, sev: string = 'info'): void {
    const e = div(`toast ${sev}`, text);
    this.toasts.append(e);
    setTimeout(() => e.classList.add('out'), 5200);
    setTimeout(() => e.remove(), 5800);
    while (this.toasts.children.length > 5) this.toasts.firstElementChild?.remove();
  }

  pushEvents(events: EventLogEntry[]): void {
    const cw = this.api.cw;
    const me = cw.playerRealm;
    for (const e of events) {
      const relevant = e.realm === me || e.other === me || (e.kind === 'victory' || e.kind === 'defeat' || e.kind === 'season');
      if (!relevant) continue;
      this.toast(describeEvent(e, (id) => this.api.geo().provinces[id]?.name ?? ''), e.severity);
      if (e.severity === 'bad') this.api.sfx('alert');
      else if (e.kind === 'battle') this.api.sfx('clash');
      else if (e.kind === 'tax') this.api.sfx('coin');
    }
    if (this.drawer === 'log') this.renderDrawer();
  }

  setMode(m: MapMode): void {
    // store first: the UI reads its mode from there, so the button row and the scene never disagree
    if (this.api.ui.get().mapMode !== m) this.api.ui.set({ mapMode: m });
    else {
      this.mode = m;
      this.update(true);
    }
  }

  openDrawer(d: Drawer): void {
    const next = this.api.ui.get().drawer === d ? null : d;
    // the log badge is "unread since I last opened it", so mark it read before the store notifies
    if (next === 'log') this.logRead = this.api.cw.events.length ? this.api.cw.events[this.api.cw.events.length - 1]!.id : 0;
    this.api.ui.set({ drawer: next });
  }

  /* ------------------------------------------------------------------ top bars */
  /**
   * Diff-based HUD state. The overlay used to be rebuilt from scratch 4x per second: every frame
   * allocated ~40 nodes and threw away click targets (a button under the cursor could vanish
   * mid-click, and the GC churn showed up in frame times). Now the tree is built once and only the
   * values that actually changed are written.
   */
  private nodes: {
    root: HTMLElement | null;
    realm: string;
    stats: HTMLElement[];
    flags: HTMLElement | null;
    date: HTMLElement | null;
    speed: HTMLElement | null;
    modes: HTMLElement | null;
    flagSig: string;
  } = { root: null, realm: '', stats: [], flags: null, date: null, speed: null, modes: null, flagSig: '' };

  update(force = false): void {
    const cw = this.api.cw;
    const realm = cw.player;
    if (!realm || !cw.ready) return;
    if (!force && this.busy()) return;
    const geo = this.api.geo();
    const rebuild = force || this.nodes.root !== this.topLeft || this.nodes.realm !== `${cw.playerRealm}:${realm.dynasty}:${this.mode}:${this.api.geo()?.seed}`;
    if (!rebuild) {
      this.patch(realm, cw);
      return;
    }
    this.nodes.realm = `${cw.playerRealm}:${realm.dynasty}:${this.mode}:${this.api.geo()?.seed}`;
    this.nodes.root = this.topLeft;
    clear(this.topLeft);
    const crest = el('img', 'crest');
    crest.src = crestDataUrl(realm.banner ?? realm.color, realm.emblem, 72);
    const portrait = div('portrait', glyphNode('crown', 15, 'crown'), span('initial', realm.ruler.name.slice(0, 1)));
    portrait.style.setProperty('--c', hex(realm.color));
    // Emoji used to live here; they render differently on every platform (and not at all on some),
    // which changed the HUD's hierarchy by OS. `statValue` draws an engraved glyph, a tabular number
    // and the label, so a column of statistics lines up and a screen reader gets a name.
    const stat = (glyphName: IconName, val: string, sub: string, tip: string, low = false): HTMLElement =>
      statValue({ glyph: glyphName, label: tip, value: val, sub, low });
    const net = realm.income;
    const names = div('names',
      div('kname', realm.name),
      div('rname', span('dynasty-name', t('court.house', { name: realm.dynasty })), span('ruler-name', ` · ${realm.ruler.name} (${realm.ruler.age})`)),
    );
    const details = button('', () => this.api.openModal('court'), 'hud-details', t('mobile.tapDetails'));
    details.append(span('hud-details-label', t('mobile.tapDetails')), icon('chevronDown', { size: 14 }));
    details.setAttribute('aria-label', t('mobile.tapDetails'));
    const head = div('dynasty', portrait, crest, names, details);
    // Tax is assessed into the provinces and only lands here when a caravan arrives, so the gold
    // column shows what is still out there. Otherwise the player sees a healthy rate but a frozen
    // treasury and has no way to learn that the wagons are the missing link.
    const held = cw.provinces.reduce((sum, p) => {
      if (p.owner !== cw.playerRealm || p.controller !== cw.playerRealm) return sum;
      const cityId = taxCityForProvince(geo.provinces, p.id);
      const city = cityId >= 0 ? cw.provinces[cityId] : undefined;
      return city && city.owner === cw.playerRealm && city.controller === cw.playerRealm && city.siegeId < 0 ? sum + (p.heldTax ?? 0) : sum;
    }, 0);
    const goldSub = held >= 1 ? `${net >= 0 ? '+' : ''}${fmtNum(net)}/${t('unit.month')} · ${t('hud.heldTax', { gold: fmtNum(held) })}` : `${net >= 0 ? '+' : ''}${fmtNum(net)}/${t('unit.month')}`;
    const cityCount = geo.provinces.reduce((count, province) =>
      count + (province.settlement === 'city' && cw.provinces[province.id]?.owner === cw.playerRealm ? 1 : 0), 0);
    const royalHouseSize = realm.heir ? 2 : 1;
    const stats = div('stats',
      stat('coin', fmtNum(realm.gold), goldSub, t('hud.gold'), net < 0),
      stat('manpower', fmtNum(realm.manpower), `+${fmtNum(realm.manpowerRate)}`, t('hud.manpower'), realm.manpower < 500),
      stat('supply', fmtNum(realm.supplies), '', t('hud.supplies')),
      stat('stability', `${Math.round(realm.stability)}`, '', t('hud.stability'), realm.stability < 0),
      stat('prestige', fmtNum(realm.score), `${Math.round(realm.prestige)}`, t('hud.prestige')),
      stat('shield', fmtNum(realm.provinceCount), '', t('hud.provinces')),
      stat('city', fmtNum(cityCount), '', t('hud.cities')),
      stat('crown', String(royalHouseSize), '', t('hud.royalHouse')),
    );
    [...stats.children].slice(5).forEach((node) => node.classList.add('hud-extra-stat'));
    // remember the value nodes so `patch()` can update them in place
    this.nodes.stats = [...stats.children].map((c) => c.querySelector('.val') as HTMLElement).filter(Boolean);
    // alerts
    const unread = cw.events.filter((e) => e.id > this.logRead && (e.realm === cw.playerRealm || e.other === cw.playerRealm) && (e.kind === 'courier' || e.kind === 'report' || e.kind === 'battle' || e.kind === 'siegeEnd')).length;
    let lowLoyal = -1;
    let lowCount = 0;
    let worst = 100;
    for (const p of cw.provinces) if (p.owner === cw.playerRealm && p.loyalty < 38) {
      lowCount++;
      if (p.loyalty < worst) {
        worst = p.loyalty;
        lowLoyal = p.id;
      }
    }
    const sieges = [...cw.sieges.values()].filter((s) => s.attacker === cw.playerRealm || cw.provinces[s.province]?.owner === cw.playerRealm);
    const offers = (cw.diplomacy?.offers ?? []).filter((o) => o.to === cw.playerRealm);
    const flags = div('flags');
    const flag = (glyphName: IconName, n: number, tip: string, fn: () => void): void => {
      if (n <= 0) return;
      const b = button('', fn, 'flag', tip);
      b.append(icon(glyphName, { size: 13 }), span('flag-n', String(n)));
      b.setAttribute('aria-label', `${tip} (${n})`);
      flags.append(b);
    };
    flag('scroll', unread, t('hud.flagReports'), () => this.openDrawer('log'));
    flag('alert', lowCount, t('hud.flagLoyalty'), () => {
      const g = geo.provinces[lowLoyal];
      if (g) {
        this.api.focusOn(g.x, g.z, 160);
        this.api.selectProvince(lowLoyal);
      }
    });
    flag('siege', sieges.length, t('hud.flagSieges'), () => {
      const s = sieges[0];
      if (s) {
        const g = geo.provinces[s.province]!;
        this.api.focusOn(g.x, g.z, 150);
        this.api.selectEntity('siege', s.id);
      }
    });
    flag('diplomacy', offers.length, t('hud.flagOffers'), () => this.api.openModal('diplomacy'));
    const qbtn = (glyphName: IconName, label: string, fn: () => void): HTMLButtonElement => {
      const b = button('', fn, 'qbtn', label);
      b.append(icon(glyphName, { size: 16 }));
      b.setAttribute('aria-label', label);
      return b;
    };
    const quick = div('quick',
      qbtn('diplomacy', t('hud.diplomacy'), () => this.api.openModal('diplomacy')),
      qbtn('crown', t('hud.court'), () => this.api.openModal('court')),
      qbtn('scroll', t('hud.edicts'), () => this.api.openModal('edicts')),
      qbtn('sword', t('hud.ledger'), () => this.api.openModal('ledger')),
      qbtn('seal', t('hud.kurultay'), () => {
        const a = this.api.sel.armies[0] ?? [...cw.armies.values()].find((x) => x.owner === cw.playerRealm && (x.battle >= 0 || x.siege >= 0))?.id;
        if (a === undefined) {
          this.toast(t('hud.selectArmyFirst'), 'warn');
          return;
        }
        const army = cw.armies.get(a);
        if (!army) return;
        if (army.siege >= 0) {
          const siege = cw.sieges.get(army.siege);
          if (siege) this.api.openCouncil('siege', army.id, siege.province);
        } else if (army.battle >= 0) this.api.openCouncil('battle', army.id, -1);
        else this.api.openCouncil('campaign', army.id, -1);
      }),
      qbtn('march', t('hud.couriers'), () => this.api.openModal('couriers')),
    );
    this.topLeft.append(head, stats, flags, quick);
    repaintIcons(this.topLeft);
    this.nodes.flags = flags;
    this.nodes.flagSig = [unread, lowCount, sieges.length, offers.length].map((n) => (n > 0 ? 1 : 0)).join('');
    // time / map control cluster
    const doy = Math.floor(cw.tick / 10) % 360;
    const season: Season = SEASONS[Math.floor(doy / 90)]!;
    const cam = this.api.scene.controller.focus;
    const rw = cw.weather[clamp(Math.floor((cam.z / WORLD_SIZE) * WEATHER_GRID), 0, 3) * 4 + clamp(Math.floor((cam.x / WORLD_SIZE) * WEATHER_GRID), 0, 3)];
    const night = this.api.scene.nightAmount;
    const sunElev = Math.sin(this.api.scene.dayTime * Math.PI * 2);
    const todGlyph: IconName = night > 0.55 ? 'star' : Math.abs(sunElev) < 0.28 ? 'clock' : 'clock';
    const todLabel = night > 0.55 ? t('daytime.night') : Math.abs(sunElev) < 0.28 ? t('daytime.dusk') : t('daytime.day');
    const date = div('date', span('season', SEASON_ICON[season]), span('d', formatDate(cw.day, START_YEAR)));
    const tod = span('tod');
    tod.append(icon(todGlyph, { size: 14 }), span('sub', `${todLabel}${rw ? ` · ${tt(`weather.${rw.kind}`)}` : ''}`));
    date.append(tod);
    const dateExpander = button('', () => {
      const expanded = this.clusterBox.classList.toggle('date-expanded');
      dateExpander.setAttribute('aria-expanded', String(expanded));
    }, 'date-expander', t('mobile.mapModes'));
    dateExpander.append(icon('chevronDown', { size: 13 }));
    dateExpander.setAttribute('aria-label', t('mobile.mapModes'));
    dateExpander.setAttribute('aria-expanded', String(this.clusterBox.classList.contains('date-expanded')));
    date.append(dateExpander);

    if (cw.speed > 3) this.clusterBox.classList.add('speed-expanded');
    else if (this.lastClusterSpeed > 3) this.clusterBox.classList.remove('speed-expanded');
    const speed = div('speed');
    const desktopPause = button('', () => this.api.setPaused(!cw.paused), `sbtn desktop-pause ${cw.paused ? 'active' : ''}`, t('hud.pause'));
    desktopPause.disabled = this.api.guestView();
    desktopPause.dataset.glyph = cw.paused ? 'play' : 'pause';
    desktopPause.append(icon(cw.paused ? 'play' : 'pause', { size: 12 }));
    desktopPause.setAttribute('aria-label', t('hud.pause'));
    speed.append(desktopPause);
    const appendSpeedButton = (container: HTMLElement, i: number): void => {
      const speedButton = button(`${i}x`, () => this.api.send({ type: 'setSpeed', speed: i }), `sbtn ${!cw.paused && cw.speed === i ? 'active' : ''} ${cw.speed === i ? 'cur' : ''}`);
      speedButton.dataset.speed = String(i);
      speedButton.disabled = this.api.guestView();
      speedButton.setAttribute('aria-pressed', String(cw.speed === i));
      container.append(speedButton);
    };
    const speedMain = div('speed-main');
    for (let i = 1; i <= 3; i++) appendSpeedButton(speedMain, i);
    speed.append(speedMain);
    const speedMore = button('', () => {
      const expanded = this.clusterBox.classList.toggle('speed-expanded');
      speedMore.setAttribute('aria-expanded', String(expanded));
    }, 'speed-more', t('mobile.moreSpeeds'));
    speedMore.append(icon('chevronDown', { size: 12 }));
    speedMore.setAttribute('aria-label', t('mobile.moreSpeeds'));
    speedMore.setAttribute('aria-expanded', String(this.clusterBox.classList.contains('speed-expanded')));
    speed.append(speedMore);
    const speedExtra = div('speed-extra');
    appendSpeedButton(speedExtra, 4);
    appendSpeedButton(speedExtra, 5);
    speed.append(speedExtra);

    const transport = div('transport');
    const playBtn = button('', () => this.api.setPaused(false), 'transport-button transport-play', t('mobile.resume'));
    playBtn.append(icon('play', { size: 15 }));
    playBtn.disabled = this.api.guestView();
    playBtn.classList.toggle('active', !cw.paused);
    playBtn.setAttribute('aria-pressed', String(!cw.paused));
    playBtn.setAttribute('aria-label', t('mobile.resume'));
    const fastBtn = button('', () => {
      this.api.setPaused(false);
      this.api.send({ type: 'setSpeed', speed: Math.min(5, cw.speed + 1) });
    }, 'transport-button transport-fast', t('mobile.fastForward'));
    fastBtn.append(icon('fastForward', { size: 15 }));
    fastBtn.disabled = this.api.guestView() || cw.speed >= 5;
    fastBtn.setAttribute('aria-label', t('mobile.fastForward'));
    const pauseBtn = button('', () => this.api.setPaused(true), 'transport-button transport-pause', t('mobile.pause'));
    pauseBtn.append(icon('pause', { size: 15 }));
    pauseBtn.disabled = this.api.guestView();
    pauseBtn.classList.toggle('active', cw.paused);
    pauseBtn.setAttribute('aria-pressed', String(cw.paused));
    pauseBtn.setAttribute('aria-label', t('mobile.pause'));
    transport.append(playBtn, fastBtn, pauseBtn);
    const timeControls = div('time-controls', transport, speed);

    const modes = div('modes');
    for (const m of MAP_MODES) modes.append(button(tt(`mapmode.${m}`), () => {
      this.api.scene.setMapMode(m);
      this.setMode(m);
    }, `mbtn ${this.mode === m ? 'active' : ''}`));
    clear(this.clusterBox);
    this.clusterBox.append(date, timeControls, modes);
    repaintIcons(this.clusterBox);
    this.nodes.date = date;
    this.nodes.speed = speed;
    this.nodes.modes = modes;
    this.lastClusterSpeed = cw.speed;
    void force;
  }

  /** Write only what changed — called on the 4 Hz tick instead of rebuilding the HUD. */
  private patch(realm: Realm, cw: ClientWorld): void {
    const set = (node: HTMLElement | null | undefined, value: string): void => {
      if (node && node.textContent !== value) node.textContent = value;
    };
    const [gold, manpower, supplies, stability, score, provinceCount, cityCount, royalHouse] = this.nodes.stats;
    const net = realm.income;
    set(gold, fmtNum(realm.gold));
    set(gold?.parentElement?.querySelector('.sub') as HTMLElement | null, `${net >= 0 ? '+' : ''}${fmtNum(net)}/${t('unit.month')}`);
    set(manpower, fmtNum(realm.manpower));
    set(manpower?.parentElement?.querySelector('.sub') as HTMLElement | null, `+${fmtNum(realm.manpowerRate)}`);
    set(supplies, fmtNum(realm.supplies));
    set(stability, `${Math.round(realm.stability)}`);
    set(score, fmtNum(realm.score));
    set(score?.parentElement?.querySelector('.sub') as HTMLElement | null, `${Math.round(realm.prestige)}`);
    set(provinceCount, fmtNum(realm.provinceCount));
    const cities = this.api.geo().provinces.reduce((count, province) =>
      count + (province.settlement === 'city' && cw.provinces[province.id]?.owner === cw.playerRealm ? 1 : 0), 0);
    set(cityCount, fmtNum(cities));
    set(royalHouse, realm.heir ? '2' : '1');
    // The time/speed/mode cluster is NOT patched here any more: those values live in `api.ui`
    // (phase 2.5) and `patchCluster()` is driven by store selectors, so a tick that only moves gold
    // no longer touches the clock. `cw` stays referenced for the flag counts below.
    void cw;
    // flag counts change often (unread reports, sieges, offers) — but so cheaply that recomputing
    // them beats rebuilding four buttons
    const flags = this.nodes.flags;
    if (flags) {
      const unread = cw.events.filter((e) => e.id > this.logRead && (e.realm === cw.playerRealm || e.other === cw.playerRealm) && (e.kind === 'courier' || e.kind === 'report' || e.kind === 'battle' || e.kind === 'siegeEnd')).length;
      let lowCount = 0;
      for (const p of cw.provinces) if (p.owner === cw.playerRealm && p.loyalty < 38) lowCount++;
      const sieges = [...cw.sieges.values()].filter((s) => s.attacker === cw.playerRealm || cw.provinces[s.province]?.owner === cw.playerRealm).length;
      const offers = (cw.diplomacy?.offers ?? []).filter((o) => o.to === cw.playerRealm).length;
      const counts = [unread, lowCount, sieges, offers];
      // a flag appears/disappears when its count crosses zero — only then do we rebuild the row
      const sig = counts.map((n) => (n > 0 ? 1 : 0)).join('');
      if (sig !== this.nodes.flagSig) this.update(true);
      else {
        [...flags.children].forEach((b, i) => {
          const n = counts[i];
          if (n === undefined || n <= 0) return;
          const label = b.textContent ?? '';
          const icon = label.slice(0, Math.max(0, label.lastIndexOf(' ')));
          const wanted = `${icon} ${n}`;
          if (label !== wanted) b.textContent = wanted;
        });
      }
    }
    const speedBtns = this.nodes.speed ? [...this.nodes.speed.querySelectorAll<HTMLButtonElement>('[data-speed]')] : [];
    speedBtns.forEach((b) => {
      const active = cw.speed === Number(b.dataset.speed);
      b.classList.toggle('active', !cw.paused && active);
      b.classList.toggle('cur', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  /* ------------------------------------------------------------------ minimap */
  drawMinimap(): void {
    const geo = this.api.geo();
    const cw = this.api.cw;
    const now = performance.now();
    if (now - this.lastMini < 500) return;
    this.lastMini = now;
    const ctx = this.mini.getContext('2d');
    if (!ctx) return;
    const N = 220;
    if (!this.miniShade) {
      this.miniShade = new Float32Array(N * N);
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const x = ((i + 0.5) / N) * WORLD_SIZE;
          const z = ((j + 0.5) / N) * WORLD_SIZE;
          const h = geo.hf.getHeight(x, z);
          const hn = geo.hf.getHeight(x - 6, z - 6);
          this.miniShade[j * N + i] = clamp(0.85 + (h - hn) * 0.07 + h * 0.003, 0.5, 1.3);
        }
    }
    if (!this.miniBase || this.miniOwnersVersion !== cw.ownersVersion) {
      this.miniOwnersVersion = cw.ownersVersion;
      const img = ctx.createImageData(N, N);
      const step = geo.raster.length ** 0.5 / N;
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const pid = geo.raster[Math.floor((j + 0.5) * step) * Math.floor(step * N) + Math.floor((i + 0.5) * step)]!;
          const o = (j * N + i) * 4;
          if (pid === 65535) {
            img.data[o] = 28;
            img.data[o + 1] = 62;
            img.data[o + 2] = 92;
          } else {
            const p = cw.provinces[pid];
            const c = p ? cw.realmColor(p.controller >= 0 ? p.owner : p.owner) : 0x777777;
            const sh = this.miniShade[j * N + i]!;
            img.data[o] = clamp(((c >> 16) & 255) * 0.8 * sh + 18, 0, 255);
            img.data[o + 1] = clamp(((c >> 8) & 255) * 0.8 * sh + 18, 0, 255);
            img.data[o + 2] = clamp((c & 255) * 0.8 * sh + 18, 0, 255);
          }
          img.data[o + 3] = 255;
        }
      this.miniBase = img;
    }
    ctx.putImageData(this.miniBase, 0, 0);
    const k = N / WORLD_SIZE;
    for (const a of cw.armies.values()) {
      const mine = a.owner === cw.playerRealm;
      if (!mine && !this.api.scene.isFriendlyRealm(a.owner) && cw.sandbox.fogOfWar && !this.api.scene.fog.isVisible(a.x, a.z)) continue;
      ctx.fillStyle = mine ? CANVAS.self : this.api.scene.isFriendlyRealm(a.owner) ? CANVAS.ally : CANVAS.enemy;
      ctx.fillRect(a.x * k - 1.5, a.z * k - 1.5, 3, 3);
    }
    for (const b of cw.battles.values()) {
      ctx.fillStyle = CANVAS.battle;
      ctx.beginPath();
      ctx.arc(b.x * k, b.z * k, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // camera footprint
    const pts: { x: number; z: number }[] = [];
    for (const [nx, ny] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]] as const) {
      const p = this.api.scene.pickTerrainNdc(nx, ny);
      if (p) pts.push(p);
    }
    if (pts.length === 4) {
      ctx.strokeStyle = CANVAS.viewport;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x * k, p.z * k) : ctx.lineTo(p.x * k, p.z * k)));
      ctx.closePath();
      ctx.stroke();
    }
    ctx.strokeStyle = CANVAS.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, N - 2, N - 2);
  }

  /* ------------------------------------------------------------------ drawers */
  /**
   * The open drawer is store state (`ui.drawer`); this method only reflects it. Callers that want to
   * change it use `openDrawer()`, which sets the store, which calls back here — one direction only.
   */
  renderDrawer(drawer: Drawer = this.api.ui.get().drawer): void {
    this.drawer = drawer;
    clear(this.drawerBox);
    if (!this.drawer) {
      this.drawerBox.classList.add('hidden');
      return;
    }
    this.drawerBox.classList.remove('hidden');
    const title = this.drawer === 'ledger' ? t('hud.ledger') : this.drawer === 'couriers' ? t('couriers.title') : t('log.title');
    this.drawerBox.append(div('drawer-head', el('h3', '', title), closeButton(() => this.openDrawer(this.drawer))));
    const body = div('drawer-body');
    if (this.drawer === 'ledger') this.fillLedger(body);
    else if (this.drawer === 'couriers') this.fillCouriers(body);
    else this.fillLog(body);
    this.drawerBox.append(body);
  }

  private fillLog(body: HTMLElement): void {
    const cw = this.api.cw;
    const categoryOptions: { value: LogCategory; label: string }[] = [
      { value: 'all', label: t('log.filter.all') },
      { value: 'military', label: t('log.filter.military') },
      { value: 'diplomacy', label: t('log.filter.diplomacy') },
      { value: 'economy', label: t('log.filter.economy') },
      { value: 'couriers', label: t('log.filter.couriers') },
      { value: 'settlements', label: t('log.filter.settlements') },
      { value: 'court', label: t('log.filter.court') },
      { value: 'other', label: t('log.filter.other') },
    ];
    const allowedKinds = this.logCategory === 'all' ? LOG_EVENT_KINDS : LOG_CATEGORY_KINDS[this.logCategory];
    if (this.logKind !== 'all' && !allowedKinds.includes(this.logKind)) this.logKind = 'all';
    const kindOptions: { value: LogKindFilter; label: string }[] = [
      { value: 'all', label: t('log.filter.anyKind') },
      ...allowedKinds.map((kind) => ({ value: kind, label: logKindLabel(kind) })),
    ];
    body.append(div('log-filters',
      field(t('log.filter.category'), select(categoryOptions, this.logCategory, (value) => {
        this.logCategory = value;
        this.logKind = 'all';
        this.renderDrawer('log');
      })),
      field(t('log.filter.kind'), select(kindOptions, this.logKind, (value) => {
        this.logKind = value;
        this.renderDrawer('log');
      })),
    ));
    const list = [...cw.events].reverse().filter((event) =>
      (this.logCategory === 'all' || LOG_CATEGORY_KINDS[this.logCategory].includes(event.kind)) &&
      (this.logKind === 'all' || event.kind === this.logKind),
    ).slice(0, 80);
    if (!list.length) body.append(div('hint', cw.events.length ? t('log.filter.noMatch') : t('log.empty')));
    for (const e of list) {
      const row = div(`log-row ${e.severity}`, span('when', formatDate(Math.floor(e.tick / 10), START_YEAR)), span('what', describeEvent(e, (id) => this.api.geo().provinces[id]?.name ?? '')));
      if (e.province >= 0) {
        row.classList.add('click');
        row.addEventListener('click', () => {
          const g = this.api.geo().provinces[e.province];
          if (g) this.api.focusOn(g.x, g.z, 170);
        });
      }
      body.append(row);
    }
  }

  private fillLedger(body: HTMLElement): void {
    const cw = this.api.cw;
    const geo = this.api.geo();
    const mine = [...cw.armies.values()].filter((a) => a.owner === cw.playerRealm).sort((a, b) => armyTotal(b) - armyTotal(a));
    if (!mine.length) body.append(div('hint', t('ledger.empty')));
    for (const a of mine) {
      const row = div(`ledger-row ${this.api.sel.armies.includes(a.id) ? 'sel' : ''}`,
        span('ic', TITLE_ICON[a.commander.title] ?? ''),
        div('lr-main', div('lr-name', armyName(a)), div('lr-sub', `${STANCE_ICON[a.stance]} ${tt(`stance.${a.stance}`)} · ${geo.provinces[a.lastProvince]?.name ?? ''}`), bar(a.organization, 'org')),
        span('lr-men', fmtNum(armyTotal(a))),
      );
      row.addEventListener('click', () => {
        this.api.selectArmies([a.id]);
        this.api.focusOn(a.x, a.z, 140);
      });
      row.append(glyphButton('gear', t('formation.title'), () => this.api.openModal('formation', a.id)));
      body.append(row);
    }
    const corps = [...cw.corps.values()].filter((c) => c.owner === cw.playerRealm);
    body.append(el('h4', '', t('ledger.corps')));
    if (!corps.length) body.append(div('hint', t('ledger.corpsHint')));
    for (const c of corps) {
      body.append(div('ledger-row', span('ic', `#${c.key}`), div('lr-main', div('lr-name', t('ledger.corpsName', { n: c.key })), div('lr-sub', t('ledger.armiesCount', { n: c.armyIds.length }))), button(t('ledger.select'), () => this.api.selectArmies(c.armyIds), 'btn small')));
    }
  }

  private fillTaxByCity(body: HTMLElement): void {
    const cw = this.api.cw;
    const geo = this.api.geo();
    const groups = new Map<number, { total: number; provinces: string[] }>();
    for (const p of cw.provinces) {
      if (p.owner !== cw.playerRealm || p.controller !== cw.playerRealm) continue;
      const cityId = taxCityForProvince(geo.provinces, p.id);
      const city = cityId >= 0 ? cw.provinces[cityId] : undefined;
      if (cityId < 0 || !city || city.owner !== cw.playerRealm || city.controller !== cw.playerRealm || city.siegeId >= 0) continue;
      const group = groups.get(cityId) ?? { total: 0, provinces: [] };
      group.total += p.heldTax ?? 0;
      group.provinces.push(geo.provinces[p.id]?.name ?? String(p.id));
      groups.set(cityId, group);
    }
    body.append(el('h4', '', t('couriers.taxByCity')));
    if (groups.size === 0) body.append(div('hint', t('couriers.taxNone')));
    for (const [cityId, group] of [...groups].sort((a, b) => b[1].total - a[1].total || a[0] - b[0])) {
      const city = geo.provinces[cityId];
      if (!city) continue;
      const row = div('courier-row tax-city-row', glyph('city', 13),
        div('lr-main', div('lr-name', `${city.name} · ${fmtNum(group.total)}`), div('lr-sub', group.provinces.join(' · '))),
        span('tax-city-count', String(group.provinces.length)),
      );
      row.title = t('couriers.taxSources', { n: group.provinces.length });
      row.addEventListener('click', () => this.api.focusOn(city.x, city.z, 160));
      body.append(row);
    }
  }

  private fillCouriers(body: HTMLElement): void {
    const cw = this.api.cw;
    const geo = this.api.geo();
    this.fillTaxByCity(body);
    const mine = [...cw.couriers.values()].filter((c) => c.owner === cw.playerRealm || c.tradePartner === cw.playerRealm);
    if (!mine.length) body.append(div('hint', t('couriers.empty')));
    for (const c of mine) {
      const row = div('courier-row',
        glyph(c.type === 'caravan' ? 'caravan' : PAYLOAD_ICON[c.payload], 13),
        div('lr-main',
          div('lr-name', `${tt(`payload.${c.trade ? 'trade' : c.payload}`)}${c.gold > 0 ? ` · ${fmtNum(c.gold)}` : ''}${c.manpower > 0 ? ` · ${fmtNum(c.manpower)}` : ''}`),
          div('lr-sub', `${geo.provinces[c.origin]?.name ?? ''} → ${geo.provinces[c.dest]?.name ?? ''}`),
          div('lr-sub', `${t('couriers.eta', { d: c.eta.toFixed(1) })} · ${tt(`route.${c.mode}`)} · ${c.reroutes ? t('couriers.rerouted', { n: c.reroutes }) : ''}`),
        ),
        span('risk', c.risk < 0 ? '—' : `${Math.round(c.risk * 100)}%`),
      );
      (row.querySelector('.risk') as HTMLElement).style.background = riskColor(c.risk);
      row.addEventListener('click', () => {
        this.api.focusOn(c.x, c.z, 140);
        this.api.selectEntity('courier', c.id);
      });
      body.append(row);
    }
    // send form
    const f = this.sendForm;
    const owned = cw.provinces.filter((p) => p.owner === cw.playerRealm);
    const provOpts = owned.map((p) => ({ value: String(p.id), label: geo.provinces[p.id]!.name }));
    if (f.from < 0 || !owned.some((p) => p.id === f.from)) f.from = cw.player?.capital ?? owned[0]?.id ?? -1;
    if (f.to < 0 || !owned.some((p) => p.id === f.to)) f.to = owned[0]?.id ?? -1;
    const armies = [...cw.armies.values()].filter((a) => a.owner === cw.playerRealm);
    body.append(el('h4', '', t('couriers.send')));
    const goldIn = el('input', 'text');
    goldIn.type = 'number';
    goldIn.min = '0';
    goldIn.value = String(f.gold);
    goldIn.addEventListener('input', () => (f.gold = Number(goldIn.value)));
    body.append(
      field(t('couriers.payload'), select(COURIER_PAYLOADS.map((p) => ({ value: p, label: tt(`payload.${p}`) })), f.kind, (v) => {
        f.kind = v;
        this.renderDrawer();
      })),
      field(t('couriers.from'), select(provOpts, String(f.from), (v) => (f.from = Number(v)))),
      field(t('couriers.to'), select(provOpts, String(f.to), (v) => (f.to = Number(v)))),
    );
    if (f.kind === 'gold' || f.kind === 'reinforce') body.append(field(f.kind === 'gold' ? t('couriers.gold') : t('couriers.men'), goldIn));
    if (f.kind === 'gold') body.append(field(t('couriers.invest'), select([{ value: '', label: t('couriers.noInvest') }, ...BUILDINGS.map((b) => ({ value: b as string, label: `${tt(`building.${b}`)} · ${buildingCost(cw.provinces[f.to]?.buildings[b] ?? 0)}` }))], f.invest, (v) => (f.invest = v as BuildingId | ''))));
    if (f.kind === 'order' || f.kind === 'reinforce') body.append(field(t('couriers.army'), select(armies.map((a) => ({ value: String(a.id), label: armyName(a) })), String(f.armyId), (v) => (f.armyId = Number(v)))));
    if (f.kind === 'order') body.append(field(t('couriers.order'), select(ORDER_KINDS.filter((o) => o !== 'none').map((o) => ({ value: o, label: tt(`order.${o}`) })), f.order, (v) => (f.order = v))));
    body.append(
      field(t('couriers.route'), select([{ value: 'fastest', label: tt('route.fastest') }, { value: 'safest', label: tt('route.safest') }], f.mode, (v) => (f.mode = v as RouteMode))),
      button(t('couriers.dispatch'), () => {
        if (f.armyId < 0 && armies[0]) f.armyId = armies[0].id;
        this.api.send({
          type: 'courier', kind: f.kind, from: f.from, to: f.to,
          gold: f.kind === 'gold' ? f.gold : 0,
          manpower: f.kind === 'reinforce' ? f.gold : 0,
          armyId: f.kind === 'order' || f.kind === 'reinforce' ? f.armyId : -1,
          mode: f.mode,
          invest: f.kind === 'order' ? f.order : f.kind === 'gold' ? f.invest : '',
        });
        this.api.sfx('horn');
      }, 'btn primary'),
    );

    // Multi-order courier bundle
    const bf = this.bundleForm;
    if (bf.to < 0 || !owned.some((p) => p.id === bf.to)) bf.to = cw.player?.capital ?? owned[0]?.id ?? -1;
    const hero = cw.player ? cw.armies.get(cw.player.heroArmyId) : undefined;
    const originProv = hero && hero.lastProvince >= 0 ? hero.lastProvince : cw.player?.capital ?? f.from;
    const taskLabel = (tk: CourierTask): string => {
      switch (tk.kind) {
        case 'collectTax': return t('task.collectTax');
        case 'holdCourt': return t('task.holdCourt');
        case 'governor': return bound('task.governor');
        case 'invest': return t('task.invest', { building: tt(`building.${tk.building}`) });
        case 'recruit': return t('task.recruit', { count: tk.count, unit: tt(`unit.${tk.unit}`) });
        case 'raiseArmy': return t('task.raiseArmy');
        default: return tk.kind;
      }
    };
    const taskList = div('task-list');
    this.bundleTasks.forEach((tk, idx) => {
      taskList.append(div('task-item', span('', `${idx + 1}. ${taskLabel(tk)}`), glyphButton('close', t('common.close'), () => {
        this.bundleTasks.splice(idx, 1);
        this.renderDrawer();
      }, 'btn tiny')));
    });
    const bBox = div('', el('h4', '', t('couriers.bundle')),
      field(t('couriers.to'), select(provOpts, String(bf.to), (v) => (bf.to = Number(v)))),
      field(t('couriers.taskKind'), select([
        { value: 'recruit', label: t('task.recruit', { count: 100, unit: '...' }) },
        { value: 'raiseArmy', label: t('task.raiseArmy') },
        { value: 'collectTax', label: t('task.collectTax') },
        { value: 'holdCourt', label: t('task.holdCourt') },
        { value: 'governor', label: bound('task.governor') },
        { value: 'invest', label: t('task.invest', { building: '...' }) },
      ], bf.taskKind, (v) => {
        bf.taskKind = v;
        this.renderDrawer();
      })),
    );
    if (bf.taskKind === 'recruit') {
      const cntIn = el('input', 'text');
      cntIn.type = 'number';
      cntIn.min = '50';
      cntIn.step = '50';
      cntIn.value = String(bf.count);
      cntIn.addEventListener('input', () => (bf.count = Math.max(50, Number(cntIn.value) || 100)));
      bBox.append(
        field(t('sandbox.unit'), select(UNIT_TYPES.map((u) => ({ value: u, label: tt(`unit.${u}`) })), bf.unit, (v) => (bf.unit = v))),
        field(t('sandbox.count'), cntIn),
      );
    } else if (bf.taskKind === 'invest') {
      bBox.append(field(t('couriers.invest'), select(BUILDINGS.map((b) => ({ value: b, label: tt(`building.${b}`) })), bf.building, (v) => (bf.building = v))));
    }
    bBox.append(
      div('row tight',
        iconButton('star', `${t('couriers.addTask')}`, () => {
          if (bf.taskKind === 'recruit') this.bundleTasks.push({ kind: 'recruit', unit: bf.unit, count: bf.count });
          else if (bf.taskKind === 'invest') this.bundleTasks.push({ kind: 'invest', building: bf.building });
          else if (bf.taskKind === 'raiseArmy') this.bundleTasks.push({ kind: 'raiseArmy' });
          else if (bf.taskKind === 'collectTax') this.bundleTasks.push({ kind: 'collectTax' });
          else if (bf.taskKind === 'holdCourt') this.bundleTasks.push({ kind: 'holdCourt' });
          else this.bundleTasks.push({ kind: 'governor' });
          this.renderDrawer();
        }, 'btn small'),
        button(t('couriers.clearTasks'), () => {
          this.bundleTasks = [];
          this.renderDrawer();
        }, 'btn small'),
      ),
      taskList,
      button(`${t('couriers.sendBundle')} (${this.bundleTasks.length})`, () => {
        if (this.bundleTasks.length === 0) return;
        this.api.send({ type: 'courierBundle', from: originProv, to: bf.to, mode: bf.mode, tasks: [...this.bundleTasks] });
        this.bundleTasks = [];
        this.api.sfx('horn');
        this.renderDrawer();
      }, 'btn primary'),
    );
    body.append(bBox);
  }
}
