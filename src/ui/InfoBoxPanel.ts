/** Bottom-left contextual inspection card (Province / City / Army / Siege / Battle / Courier) + RoK-style city interior actions. */
import { UNIT_TYPES } from '../shared/types/entities';
import type { Army, OrderKind } from '../shared/types/entities';
import { MAX_BUILDING_LEVEL } from '../shared/types/world';
import { BUILDING_IDS as BUILDINGS } from '../data/buildings';
import type { BuildingId } from '../shared/types/world';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { crestDataUrl } from '../render/assets/AssetFactory';
import type { CityBuildingId } from '../render/scene/CityInteriorView';
import { armyTotal, recruitCost } from '../engine/combat/ArmyTemplate';
import { buildingCost } from '../engine/sim/EconomySystem';
import { fmtNum } from '../shared/util/math';
import { taxCityForProvince } from '../shared/util/tax';
import { bar, button, clear, div, el, interactionGuard, select, span } from './dom';
import { iconButton, warnLine, chip, closeButton, glyph, glyphButton } from './design/chrome';
import type { IconName } from './design/icons';
import { bound } from './i18n-bindings';
import type { GameApi } from './GameApi';
import { PAYLOAD_ICON, STANCE_ICON, TITLE_ICON, UNIT_ICON, armyName, realmName, riskColor } from './format';

export class InfoBoxPanel {
  readonly root: HTMLElement;
  private body = div('info-body');
  private pins = div('pins');
  private cityBox = div('citybox panel mobile-parchment hidden');
  private cityPick: CityBuildingId | null = null;
  private lastSig = '';
  private busyInfo: () => boolean;
  private busyCity: () => boolean;

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('infobox panel mobile-parchment hidden', this.body);
    this.busyInfo = interactionGuard(this.root);
    this.busyCity = interactionGuard(this.cityBox);
    parent.append(this.root, this.pins, this.cityBox);
    onLanguageChange(() => {
      this.lastSig = '';
      this.render();
      this.renderCity();
    });
  }

  show(): void {
    this.render();
  }
  hide(): void {
    this.root.classList.add('hidden');
    this.cityBox.classList.add('hidden');
    clear(this.pins);
  }

  openBuilding(id: CityBuildingId): void {
    this.cityPick = id;
    this.renderCity();
  }

  /** called every frame: positions interior action pins */
  updatePins(): void {
    const sc = this.api.scene;
    if (!sc.interior.isOpen) {
      if (this.pins.childElementCount) clear(this.pins);
      if (!this.cityBox.classList.contains('hidden')) this.cityBox.classList.add('hidden');
      this.cityPick = null;
      return;
    }
    const anchors = sc.interior.pinAnchors();
    if (this.pins.childElementCount !== anchors.length) {
      clear(this.pins);
      const icons: Record<CityBuildingId, IconName> = { keep: 'crown', barracks: 'sword', market: 'coin', council: 'scroll', granary: 'supply', gates: 'close' };
      for (const a of anchors) {
        const b = button(`${icons[a.id]} ${t(`city.${a.id}` as 'city.keep')}`, () => this.openBuilding(a.id), 'pin');
        b.dataset.id = a.id;
        this.pins.append(b);
      }
    }
    for (const a of anchors) {
      const b = this.pins.querySelector<HTMLElement>(`[data-id="${a.id}"]`);
      if (!b) continue;
      const s = sc.project(a.world.x, a.world.y, a.world.z);
      const display = s.visible ? '' : 'none';
      if (b.style.display !== display) b.style.display = display;
      const transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)`;
      if (b.style.transform !== transform) b.style.transform = transform;
    }
  }

  refresh(): void {
    const sel = this.api.sel;
    const cw = this.api.cw;
    let sig = `${sel.kind}|${sel.id}|${sel.province}|${sel.armies.join(',')}|${Math.floor(cw.tick / 5)}|${this.api.routeMode}`;
    if (this.busyInfo() || this.busyCity()) return;
    if (cw.paused) sig += `|p${cw.version}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.render();
    if (this.cityPick) this.renderCity();
  }

  private render(): void {
    const sel = this.api.sel;
    this.root.dataset.kind = sel.kind;
    clear(this.body);
    if (sel.kind === 'none') {
      this.root.classList.add('hidden');
      return;
    }
    this.root.classList.remove('hidden');
    if (sel.kind === 'province') this.renderProvince(sel.province);
    else if (sel.kind === 'armies') this.renderArmies();
    else if (sel.kind === 'siege') this.renderSiege(sel.id);
    else if (sel.kind === 'battle') this.renderBattle(sel.id);
    else if (sel.kind === 'courier') this.renderCourier(sel.id);
  }

  private row(label: string, value: string | HTMLElement): HTMLElement {
    return div('irow', span('il', label), typeof value === 'string' ? span('iv', value) : value);
  }

  private header(title: string | HTMLElement, sub: string, color: number, emblem: number, banner?: import('../shared/types/world').BannerDesign): HTMLElement {
    const img = el('img', 'crest');
    img.src = crestDataUrl(banner ?? color, emblem, 56);
    const titleNode = typeof title === 'string' ? div('iname', title) : title;
    return div('ihead', img, div('ititle', titleNode, div('isub', sub)), closeButton(() => this.api.clearSelection()));
  }

  /* ---------------------------------------------------------------- province */
  private renderProvince(id: number): void {
    const api = this.api;
    const cw = api.cw;
    const g = api.geo().provinces[id];
    const p = cw.provinces[id];
    if (!g || !p) return;
    const realm = cw.realms.get(p.owner);
    const mine = p.owner === cw.playerRealm;
    const attributedCity = taxCityForProvince(api.geo().provinces, id);
    const cityState = attributedCity >= 0 ? cw.provinces[attributedCity] : undefined;
    const taxCity = p.owner >= 0 && cityState && cityState.owner === p.owner && cityState.controller === p.owner && cityState.siegeId < 0 ? attributedCity : -1;
    const kind = g.settlement === 'none' ? t('settlement.none') : tt(`settlement.${g.settlement}`);
    this.body.append(this.header(g.name, `${kind} · ${tt(`biome.${g.biome}`)}`, realm?.color ?? 0x777777, realm?.emblem ?? 0, realm?.banner));
    const owner = realmName(cw, p.owner);
    this.body.append(
      this.row(t('info.owner'), p.controller !== p.owner ? `${owner} (${t('info.occupiedBy', { name: realmName(cw, p.controller) })})` : owner),
      this.row(t('info.population'), fmtNum(p.population)),
      this.row(t('info.prosperity'), div('ibar', bar(p.prosperity / Math.max(1, p.prosperityCap), 'pros'), span('', `${Math.round(p.prosperity)}/${p.prosperityCap}`))),
      this.row(t('info.development'), String(p.development)),
      this.row(t('info.loyalty'), div('ibar', bar(p.loyalty / 100, 'loy'), span('', `${Math.round(p.loyalty)}`))),
      this.row(t('info.unrest'), div('ibar', bar(p.unrest / 100, 'unrest'), span('', `${Math.round(p.unrest)}`))),
      this.row(t('info.taxHeat'), div('ibar', bar(p.taxHeat / 100, 'heat'), span('', `${Math.round(p.taxHeat)}`))),
      this.row(t('info.garrison'), fmtNum(p.garrison)),
      this.row(t('info.supply'), `${Math.round(p.supply)}`),
    );
    if (taxCity >= 0 && taxCity !== id) this.body.append(this.row(t('info.taxCity'), api.geo().provinces[taxCity]?.name ?? ''));
    if (p.siegeId >= 0) this.body.append(warnLine('siege', t('info.underSiege')));
    if (g.id === cw.throneProvince) this.body.append(warnLine('crown', t('info.throne'), true));
    if (!mine) {
      this.body.append(div('actions', button(t('info.sendArmies'), () => {
        if (api.sel.armies.length === 0) {
          const mineA = [...cw.armies.values()].filter((a) => a.owner === cw.playerRealm && !a.isHero);
          if (mineA[0]) api.selectArmies([mineA[0].id]);
        }
        api.toast(t('info.rightClickHint'), 'info');
      }, 'btn small')));
      return;
    }
    const hero = cw.player ? cw.armies.get(cw.player.heroArmyId) : undefined;
    const onSite = !!hero && Math.hypot(hero.x - g.x, hero.z - g.z) < 45;
    const viaIcon: IconName = onSite ? 'shield' : 'march';
    const acts = div('actions');
    if (taxCity >= 0) {
      acts.append(iconButton(viaIcon, t('info.collectTax'), () => api.send({ type: 'collectTax', province: id }), 'btn small'));
    }
    acts.append(iconButton(viaIcon, t('info.holdCourt'), () => api.send({ type: 'holdCourt', province: id }), 'btn small'));
    // Only offer a treasury run for assessed money that belongs to a real city pool.
    if (taxCity >= 0 && (p.heldTax ?? 0) >= 1) {
      acts.append(iconButton('caravan', t('info.sendTaxCaravan'), () => api.send({ type: 'sendTaxCaravan', expedite: false }), 'btn small'));
    }
    if (p.governor < 0) acts.append(iconButton(viaIcon, bound('info.appoint'), () => api.send({ type: 'governor', province: id }), 'btn small'));
    else {
      const b = realm?.bailiffs.find((x) => x.id === p.governor);
      if (b) acts.append(chip('scroll', `${b.name} · ${Math.round(b.loyalty)}`));
    }
    // The Divan belongs on any owned province: on a city it governs, on unsettled ground it *founds*
    // a settlement. Hiding it off the two settled kinds is what made "Divan kur" look useless.
    if (realm?.divan?.province === id) {
      acts.append(chip('diplomacy', t('divan.isHere')));
      const founding = realm.divan.founding ?? 0;
      if (founding > 0) acts.append(chip('city', t('divan.founding', { pct: Math.round(founding * 100) })));
    } else {
      acts.append(iconButton(viaIcon, g.settlement === 'none' ? t('divan.establishFrontier') : t('divan.establish'), () => api.send({ type: 'establishDivan', province: id }), 'btn small'));
    }
    this.body.append(acts);

    // Village migration & road/bridge construction
    if (g.settlement !== 'none') {
      const infra = div('actions');
      let roadTarget = -1;
      let bd = 1e18;
      for (const nb of g.neighbors) {
        const ng = api.geo().provinces[nb];
        const np = cw.provinces[nb];
        if (!ng || !np || np.owner !== cw.playerRealm || ng.settlement === 'none') continue;
        const dd = Math.hypot(ng.x - g.x, ng.z - g.z);
        if (dd < bd) {
          bd = dd;
          roadTarget = nb;
        }
      }
      if (roadTarget < 0 && g.hubCity >= 0 && g.hubCity !== id && cw.provinces[g.hubCity]?.owner === cw.playerRealm) roadTarget = g.hubCity;
      if (roadTarget >= 0) {
        infra.append(iconButton(viaIcon, bound('settlement.buildRoad'), () => api.send({ type: 'buildRoad', from: id, to: roadTarget }), 'btn small'));
      }
      if (g.riverAdj) {
        infra.append(iconButton(viaIcon, bound('settlement.buildBridge'), () => api.send({ type: 'buildBridge', province: id, x: g.x, z: g.z }), 'btn small'));
      }
      if (infra.childElementCount > 0) this.body.append(infra);
    }

    if (g.settlement === 'village') {
      const geo = api.geo();
      const candIds = new Set<number>();
      for (const n1 of g.neighbors) {
        candIds.add(n1);
        for (const n2 of geo.provinces[n1]?.neighbors ?? []) candIds.add(n2);
      }
      candIds.delete(id);
      const targets = [...candIds].map((cid) => geo.provinces[cid]).filter((cg): cg is NonNullable<typeof cg> => {
        if (!cg || cg.settlement !== 'none' || cg.fertility < 0.22) return false;
        const cp = cw.provinces[cg.id];
        return !!cp && cp.owner === cw.playerRealm && cp.controller === cw.playerRealm && geo.hf.getHeight(cg.x, cg.z) > 1.0 && geo.hf.waterDepth(cg.x, cg.z) <= 0.05;
      });
      if (targets.length > 0) {
        let destId = targets[0]!.id;
        this.body.append(div('order-row',
          span('il', t('settlement.migrate')),
          select(targets.map((tg) => ({ value: String(tg.id), label: `${tg.name} (${Math.round(tg.fertility * 100)}%)` })), String(destId), (v) => (destId = Number(v))),
          iconButton(viaIcon, bound('settlement.migrateBtn'), () => api.send({ type: 'migrateVillage', from: id, to: destId }), 'btn tiny'),
        ));
      } else {
        this.body.append(div('hint', t('settlement.migrateNone')));
      }
    }

    // investments
    const inv = div('invest', el('h4', '', t('info.investments')));
    for (const b of BUILDINGS) {
      const lvl = p.buildings[b];
      const cost = buildingCost(lvl);
      const pips = span('pips', '●'.repeat(lvl) + '○'.repeat(MAX_BUILDING_LEVEL - lvl));
      const r = div('inv-row', span('inv-name', tt(`building.${b}`)), pips);
      if (lvl < MAX_BUILDING_LEVEL) {
        r.append(
          iconButton('shield', `${cost}`, () => api.send({ type: 'invest', province: id, building: b, via: 'hero', mode: api.routeMode }), 'btn tiny', t('info.viaHero')),
          iconButton('march', `${cost}`, () => api.send({ type: 'invest', province: id, building: b, via: 'courier', mode: api.routeMode }), 'btn tiny', t('info.viaCourier')),
        );
      }
      inv.append(r);
    }
    this.body.append(inv);
    if (g.settlement === 'city' || g.settlement === 'castle') {
      const rec = div('recruit', el('h4', '', t('info.recruit')));
      const rr = div('recruit-row');
      for (const u of UNIT_TYPES) {
        if (u === 'horseArcher' && realm?.culture !== 'steppe' && realm?.culture !== 'anatolian' && realm?.culture !== 'desert' && realm?.culture !== 'eastern') continue;
        const c = recruitCost(u, 100);
        rr.append(iconButton(viaIcon, `${tt(`unit.${u}`)} +100 · ${c.gold}`, () => api.send({ type: 'recruit', province: id, unit: u, count: 100 }), 'btn tiny', tt(`unit.${u}`)));
      }
      rr.append(iconButton(viaIcon, t('info.raiseArmy'), () => api.send({ type: 'raiseArmy', province: id }), 'btn tiny'));
      rec.append(rr);
      this.body.append(rec);
    }
  }

  /* ---------------------------------------------------------------- armies */
  private nearestEnemyProvince(a: Army): number {
    const cw = this.api.cw;
    let best = -1;
    let bd = 1e9;
    const wars = cw.diplomacy?.wars ?? [];
    const currentlyVisible = cw.visibility ? new Set(cw.visibility.visible) : null;
    for (const p of cw.provinces) {
      if (p.owner === cw.playerRealm || p.owner < 0 || (currentlyVisible && !currentlyVisible.has(p.id))) continue;
      const atWar = wars.some((w) => (w.attackers.includes(cw.playerRealm) && w.defenders.includes(p.owner)) || (w.defenders.includes(cw.playerRealm) && w.attackers.includes(p.owner)));
      if (!atWar) continue;
      const g = this.api.geo().provinces[p.id]!;
      const d = Math.hypot(g.x - a.x, g.z - a.z);
      if (d < bd) {
        bd = d;
        best = p.id;
      }
    }
    return best;
  }

  private renderArmies(): void {
    const api = this.api;
    const cw = api.cw;
    const armies = api.sel.armies.map((i) => cw.armies.get(i)).filter((a): a is Army => !!a);
    if (armies.length === 0) {
      this.root.classList.add('hidden');
      return;
    }
    const a = armies[0]!;
    const realm = a.owner >= 0 ? cw.realms.get(a.owner) : undefined;
    const mine = a.owner === cw.playerRealm;
    const total = armies.reduce((s, x) => s + armyTotal(x), 0);
    this.body.append(this.header(armies.length > 1 ? t('info.armiesN', { n: armies.length }) : armyName(a), armies.length > 1 ? t('info.totalMen', { n: fmtNum(total) }) : `${TITLE_ICON[a.commander.title] ?? ''} ${tt(`title.${a.commander.title}`)} · ${realmName(cw, a.owner)}`, a.isRebel ? 0x444444 : realm?.color ?? 0x777777, realm?.emblem ?? 0));
    if (armies.length === 1) {
      this.body.append(
        this.row(t('info.stance'), `${STANCE_ICON[a.stance]} ${tt(`stance.${a.stance}`)}${a.order.kind !== 'none' ? ` · ${tt(`order.${a.order.kind}`)}` : ''}`),
        this.row(t('info.organization'), div('ibar', bar(a.organization, 'org'), span('', `${Math.round(a.organization * 100)}%`))),
        this.row(t('info.morale'), div('ibar', bar(a.morale, 'mor'), span('', `${Math.round(a.morale * 100)}%`))),
        this.row(t('info.supplies'), div('ibar', bar(a.supplies, 'sup'), span('', `${Math.round(a.supplies * 100)}%`))),
      );
      const comp = div('comp');
      for (const t0 of UNIT_TYPES) {
        const n = a.slots.filter((s) => s.type === t0).reduce((s, x) => s + x.count, 0);
        if (n > 0) comp.append(span('chip', `${UNIT_ICON[t0]} ${fmtNum(n)}`));
      }
      this.body.append(comp);
      if (a.stance === 'rout') this.body.append(warnLine('rout', t('info.routing')));
      if (a.attachedTo >= 0) this.body.append(warnLine('manpower', t('info.attached'), true));
    } else {
      const list = div('multi');
      for (const x of armies.slice(0, 8)) {
        const r = div('multi-row', span('', armyName(x)), span('', fmtNum(armyTotal(x))));
        r.addEventListener('click', () => api.selectArmies([x.id]));
        list.append(r);
      }
      this.body.append(list);
    }
    if (!mine) return;
    const ids = armies.map((x) => x.id);
    const acts = div('actions');
    acts.append(
      iconButton('march', `${t('act.camp')}`, () => api.send({ type: 'stance', ids, stance: 'camp' }), 'btn small'),
      iconButton('forest', `${t('act.ambush')}`, () => api.send({ type: 'stance', ids, stance: 'ambush' }), 'btn small'),
      iconButton('pause', `${t('act.stop')}`, () => api.send({ type: 'stop', ids }), 'btn small'),
      iconButton(a.locked ? 'unlock' : 'lock', a.locked ? t('act.unlock') : t('act.lock'), () => api.send({ type: 'lock', ids, locked: !a.locked }), 'btn small'),
    );
    if (armies.length === 1) {
      acts.append(iconButton('seal', `${t('act.formation')}`, () => api.openModal('formation', a.id), 'btn small'));
      if (armyTotal(a) >= 2) acts.append(iconButton('close', `${t('formation.split')}`, () => api.send({ type: 'split', id: a.id, slotIds: [] }), 'btn small'));
    }
    if (armies.length > 1) acts.append(iconButton('unrest', `${t('act.merge')}`, () => api.send({ type: 'merge', ids }), 'btn small'));
    acts.append(
      iconButton('manpower', `${t('act.summon')}`, () => api.send({ type: 'summon', leadId: a.id, ids: [] }), 'btn small', t('act.summonTip')),
      iconButton('alert', `${t('act.detach')}`, () => api.send({ type: 'detach', ids }), 'btn small'),
      iconButton('march', `${t('act.kurultay')}`, () => {
        if (a.siege >= 0) {
          const siege = cw.sieges.get(a.siege);
          if (siege) api.openCouncil('siege', a.id, siege.province);
        } else if (a.battle >= 0) api.openCouncil('battle', a.id, -1);
        else api.openCouncil('campaign', a.id, -1);
      }, 'btn small'),
    );
    this.body.append(acts);
    const orders = (['none', 'patrol', 'defend', 'hunt', 'raid', 'besiege', 'escort'] as OrderKind[]).map((o) => ({ value: o, label: tt(`order.${o}`) }));
    this.body.append(
      div('order-row', span('il', t('info.orders')), select(orders, a.order.kind, (v) => {
        let province = a.lastProvince;
        let entity = -1;
        if (v === 'raid' || v === 'besiege') {
          province = this.nearestEnemyProvince(a);
          if (province < 0) return;
        }
        if (v === 'escort' && armies.length > 1) entity = armies[0]!.id;
        const targetIds = v === 'escort' && armies.length > 1 ? ids.slice(1) : ids;
        api.send({ type: 'order', ids: targetIds, kind: v, province, entity });
        if (v === 'raid' || v === 'besiege') {
          const g = api.geo().provinces[province];
          if (g) api.send({ type: 'move', ids: targetIds, x: g.x, z: g.z, append: false, mode: api.routeMode });
        }
      })),
      div('order-row', span('il', t('info.routing2')), button(tt('route.fastest'), () => api.setRouteMode('fastest'), `btn tiny ${api.routeMode === 'fastest' ? 'on' : ''}`), button(tt('route.safest'), () => api.setRouteMode('safest'), `btn tiny ${api.routeMode === 'safest' ? 'on' : ''}`)),
      div('hint', t('info.armyHelp')),
    );
  }

  /* ---------------------------------------------------------------- siege / battle / courier */
  private renderSiege(id: number): void {
    const api = this.api;
    const cw = api.cw;
    const s = cw.sieges.get(id);
    if (!s) return;
    const g = api.geo().provinces[s.province]!;
    const atk = cw.realms.get(s.attacker);
    this.body.append(this.header(t('info.siegeOf', { name: g.name }), realmName(cw, s.attacker), atk?.color ?? 0x444444, atk?.emblem ?? 3));
    const p = cw.provinces[s.province]!;
    this.body.append(
      this.row(t('info.progress'), div('ibar', bar(s.progress / 100, 'siege'), span('', `${Math.round(s.progress)}%`))),
      this.row(t('info.garrison'), fmtNum(p.garrison)),
      this.row(t('info.walls'), String(p.buildings.walls)),
      this.row(t('info.mode'), tt(`siegemode.${s.mode}`)),
    );
    if (s.attacker === cw.playerRealm) {
      this.body.append(div('actions',
        iconButton('clock', `${tt('siegemode.starve')}`, () => api.send({ type: 'siegeMode', id, mode: 'starve' }), `btn small ${s.mode === 'starve' ? 'on' : ''}`),
        iconButton('fort', `${tt('siegemode.assault')}`, () => api.send({ type: 'siegeMode', id, mode: 'assault' }), `btn small ${s.mode === 'assault' ? 'on' : ''}`),
        iconButton('march', `${t('act.kurultay')}`, () => {
          const a = [...cw.armies.values()].find((x) => x.siege === id && x.owner === cw.playerRealm);
          if (a) api.openCouncil('siege', a.id, s.province);
        }, 'btn small'),
      ));
    }
  }

  private renderBattle(id: number): void {
    const api = this.api;
    const cw = api.cw;
    const b = cw.battles.get(id);
    if (!b) return;
    const g = api.geo().provinces[b.province]!;
    const side = (ids: number[]): { owner: number; name: string } => {
      const a = cw.armies.get(ids[0] ?? -1);
      return { owner: a?.owner ?? -1, name: a ? realmName(cw, a.owner) : '?' };
    };
    const A = side(b.attacker.armyIds);
    const D = side(b.defender.armyIds);
    this.body.append(this.header(t('info.battleAt', { name: g.name }), `${A.name} — ${D.name}`, cw.realmColor(A.owner), cw.realms.get(A.owner)?.emblem ?? 3));
    const sec = (s: typeof b.attacker): HTMLElement => div('lanes', ...s.sectors.map((v, i) => div('lane', span('', t(`lane.${i}` as 'lane.0')), bar(v, i === 1 ? 'org center' : 'org'))));
    this.body.append(
      this.row(`${A.name}`, `${fmtNum(b.attacker.strength)} / ${fmtNum(b.attacker.startStrength)}`), sec(b.attacker),
      this.row(`${D.name}`, `${fmtNum(b.defender.strength)} / ${fmtNum(b.defender.startStrength)}`), sec(b.defender),
      this.row(t('info.momentum'), div('ibar', bar((b.momentum + 1) / 2, 'mom'))),
      this.row(t('info.round'), String(b.round)),
      this.row(t('info.terrainBonus'), `+${Math.round(b.terrainMod * 100)}%`),
    );
    const mine = [...b.attacker.armyIds, ...b.defender.armyIds].map((i) => cw.armies.get(i)).find((a) => a?.owner === cw.playerRealm);
    if (mine) this.body.append(div('actions', iconButton('march', `${t('act.kurultay')}`, () => api.openCouncil('battle', mine.id, -1), 'btn small')));
  }

  private renderCourier(id: number): void {
    const api = this.api;
    const cw = api.cw;
    const c = cw.couriers.get(id);
    if (!c) return;
    const geo = api.geo();
    const live = api.scene.courierRenderPos(id) ?? { x: c.x, z: c.z, visible: true };
    const currentProvince = geo.provinces.reduce((best, province) => {
      const d = Math.hypot(province.x - live.x, province.z - live.z);
      return d < best.distance ? { id: province.id, distance: d } : best;
    }, { id: -1, distance: Infinity });
    const currentName = currentProvince.id >= 0 ? geo.provinces[currentProvince.id]?.name ?? '' : '';
    const realm = cw.realms.get(c.owner);
    const payloadIcon = c.type === 'caravan' ? 'caravan' : PAYLOAD_ICON[c.payload];
    const payloadTitle = div('iname courier-title', glyph(payloadIcon, 16), span('', tt(`payload.${c.trade ? 'trade' : c.payload}`)));
    this.body.append(this.header(payloadTitle, `${c.type === 'caravan' ? t('info.caravan') : t('info.courier')} · ${realmName(cw, c.owner)}`, realm?.color ?? 0x777777, realm?.emblem ?? 0));
    this.body.append(
      this.row(t('couriers.from'), geo.provinces[c.origin]?.name ?? ''),
      this.row(t('couriers.to'), geo.provinces[c.dest]?.name ?? ''),
      this.row(t('info.currentPosition'), currentName),
      this.row(t('couriers.etaLabel'), `${c.eta.toFixed(1)} ${t('unit.days')}`),
      this.row(t('couriers.route'), tt(`route.${c.mode}`)),
      this.row(t('couriers.risk'), (() => {
        const r = span('riskpill', c.risk < 0 ? '—' : `${Math.round(c.risk * 100)}%`);
        r.style.background = riskColor(c.risk);
        return r;
      })()),
      div('actions', iconButton('select', t('info.focusCourier'), () => api.focusOn(live.x, live.z, 170), 'btn small')),
    );
    if (c.gold > 0) this.body.append(this.row(t('couriers.gold'), fmtNum(c.gold)));
    if (c.manpower > 0) this.body.append(this.row(t('couriers.men'), fmtNum(c.manpower)));
  }

  /* ---------------------------------------------------------------- city interior */
  private renderCity(): void {
    const api = this.api;
    const pid = api.scene.interior.provinceId;
    const id = this.cityPick;
    clear(this.cityBox);
    if (!id || pid < 0) {
      this.cityBox.classList.add('hidden');
      return;
    }
    const cw = api.cw;
    const p = cw.provinces[pid];
    const g = api.geo().provinces[pid];
    if (!p || !g) return;
    this.cityBox.classList.remove('hidden');
    this.cityBox.append(div('drawer-head', el('h3', '', `${g.name} — ${t(`city.${id}` as 'city.keep')}`), glyphButton('close', t('common.close'), () => {
      this.cityPick = null;
      this.renderCity();
    }, 'qbtn')), div('hint', t(`city.${id}.desc` as 'city.keep.desc')));
    const acts = div('city-actions');
    switch (id) {
      case 'keep':
        acts.append(
          iconButton('stability', `${t('city.holdCourt')} · ${Math.round(30 + p.unrest * 1.5)}`, () => api.send({ type: 'holdCourt', province: pid }), 'btn'),
          iconButton('shield', `${t('city.dispatchHero')}`, () => {
            const hero = cw.player ? cw.armies.get(cw.player.heroArmyId) : undefined;
            if (hero) {
              api.selectArmies([hero.id]);
              api.focusOn(g.x, g.z, 120);
              api.toast(t('city.dispatchHint'), 'info');
            }
          }, 'btn'),
          iconButton('scroll', `${bound('info.appoint')}`, () => api.send({ type: 'governor', province: pid }), 'btn'),
        );
        break;
      case 'barracks':
        for (const u of UNIT_TYPES) {
          const c = recruitCost(u, 100);
          acts.append(button(`${tt(`unit.${u}`)} +100 · ${c.gold} / ${c.manpower}`, () => api.send({ type: 'recruit', province: pid, unit: u, count: 100 }), 'btn'));
        }
        acts.append(iconButton('star', `${t('info.raiseArmy')}`, () => api.send({ type: 'raiseArmy', province: pid }), 'btn primary'));
        break;
      case 'market':
        acts.append(iconButton('coin', `${t('info.collectTax')}`, () => api.send({ type: 'collectTax', province: pid }), 'btn'), this.investBtn(pid, 'market'));
        break;
      case 'council':
        for (const b of BUILDINGS) acts.append(this.investBtn(pid, b));
        break;
      case 'granary':
        acts.append(div('irow', span('il', t('info.supply')), span('iv', `${Math.round(p.supply)}`)), div('irow', span('il', t('hud.supplies')), span('iv', fmtNum(cw.player?.supplies ?? 0))), iconButton('supply', `${tt('edict.granary.name')}`, () => api.send({ type: 'edict', id: 'granary', enable: !(cw.player?.edicts.some((e) => e.id === 'granary') ?? false) }), 'btn'), this.investBtn(pid, 'irrigation'));
        break;
      case 'gates': {
        acts.append(div('irow', span('il', t('info.garrison')), span('iv', fmtNum(p.garrison))), div('irow', span('il', t('info.walls')), span('iv', String(p.buildings.walls))), this.investBtn(pid, 'walls'), this.investBtn(pid, 'watchtower'));
        const here = [...cw.armies.values()].filter((a) => a.owner === cw.playerRealm && Math.hypot(a.x - g.x, a.z - g.z) < 40);
        for (const a of here) acts.append(iconButton('march', `${t('city.dispatch')}: ${armyName(a)} (${fmtNum(armyTotal(a))})`, () => {
          api.send({ type: 'move', ids: [a.id], x: g.x + Math.cos(0) * 26, z: g.z + 26, append: false, mode: api.routeMode });
          api.sfx('horn');
        }, 'btn'));
        break;
      }
    }
    this.cityBox.append(acts);
  }

  private investBtn(pid: number, b: BuildingId): HTMLElement {
    const api = this.api;
    const lvl = api.cw.provinces[pid]!.buildings[b];
    const wrap = div('inv-row', span('inv-name', `${tt(`building.${b}`)} ${'●'.repeat(lvl)}${'○'.repeat(MAX_BUILDING_LEVEL - lvl)}`));
    if (lvl < MAX_BUILDING_LEVEL) {
      const cost = buildingCost(lvl);
      wrap.append(
        iconButton('shield', `${cost}`, () => api.send({ type: 'invest', province: pid, building: b, via: 'hero', mode: api.routeMode }), 'btn tiny', t('info.viaHero')),
        iconButton('march', `${cost}`, () => api.send({ type: 'invest', province: pid, building: b, via: 'courier', mode: api.routeMode }), 'btn tiny', t('info.viaCourier')),
      );
    }
    return wrap;
  }
}

