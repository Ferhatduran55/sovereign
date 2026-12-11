/** EU4/HOI4 floating map counters: pooled HTML plates, vertical stack docking with Lock/Unlock, courier/battle/siege badges, settlement plates and marquee selection. */
import { crestDataUrl } from '../render/assets/AssetFactory';
import { armyTotal, dominantUnit } from '../engine/combat/ArmyTemplate';
import { getTerrainHeight } from '../engine/map/TerrainHeightfield';
import { fmtNum } from '../shared/util/math';
import type { Army } from '../shared/types/entities';
import { t, tt } from '../shared/i18n';
import { bar, div, el, hex, span } from './dom';
import { labelled, glyph, glyphButton } from './design/chrome';
import type { GameApi } from './GameApi';
import { icon } from './design/icons';
import type { IconName } from './design/icons';
import { ARMY_STANCE_MARK, ARMY_UNIT_MARK, COMMANDER_TITLE_MARK, playerArmyIdsInStack } from './armyMarkers';
import { PAYLOAD_ICON, armyName, riskColor } from './format';

interface Pos {
  a: Army;
  x: number;
  y: number;
}

export class MapCounters {
  readonly root: HTMLElement;
  private pool = new Map<string, HTMLElement>();
  private used = new Set<string>();
  private marquee = div('marquee hidden');
  private drag: { x: number; y: number; active: boolean; shift: boolean; pointerId: number; pointerType: string } | null = null;
  private touchPointers = new Set<number>();
  private lockedStacks = new Set<number>();
  onClickPick: ((e: PointerEvent) => void) | null = null;
  onMobileOrderTarget: ((e: PointerEvent) => boolean) | null = null;
  hidden = false;

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('counters');
    this.root.append(this.marquee);
    parent.append(this.root);
    const canvas = api.scene.renderer.domElement;
    let suppressedClickTarget: Element | null = null;
    const counterTarget = (target: EventTarget | null): Element | null => target instanceof Element ? target.closest('.counter, .stack, .badge, .plate') : null;
    this.root.addEventListener('pointerup', (e) => {
      const target = counterTarget(e.target);
      if (!target || !this.onMobileOrderTarget?.(e as PointerEvent)) return;
      suppressedClickTarget = target;
      e.preventDefault();
      window.setTimeout(() => {
        if (suppressedClickTarget === target) suppressedClickTarget = null;
      }, 0);
    });
    this.root.addEventListener('click', (e) => {
      if (suppressedClickTarget !== counterTarget(e.target)) return;
      suppressedClickTarget = null;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.pointerType === 'touch') {
        this.touchPointers.add(e.pointerId);
        if (this.touchPointers.size > 1) {
          this.drag = null;
          this.marquee.classList.add('hidden');
          return;
        }
      }
      this.drag = { x: e.clientX, y: e.clientY, active: false, shift: e.shiftKey, pointerId: e.pointerId, pointerType: e.pointerType };
    });
    window.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.active && Math.hypot(dx, dy) > 7) d.active = true;
      if (!d.active) return;
      const r = this.root.getBoundingClientRect();
      this.marquee.classList.remove('hidden');
      this.marquee.style.left = `${Math.min(d.x, e.clientX) - r.left}px`;
      this.marquee.style.top = `${Math.min(d.y, e.clientY) - r.top}px`;
      this.marquee.style.width = `${Math.abs(dx)}px`;
      this.marquee.style.height = `${Math.abs(dy)}px`;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch') this.touchPointers.delete(e.pointerId);
      const d = this.drag;
      if (!d || e.pointerId !== d.pointerId) {
        if (this.touchPointers.size === 0) this.marquee.classList.add('hidden');
        return;
      }
      this.drag = null;
      this.marquee.classList.add('hidden');
      if (d.pointerType !== 'touch' && e.button !== 0) return;
      if (!d.active) {
        if (e.target === canvas) this.onClickPick?.(e);
        return;
      }
      const r = this.root.getBoundingClientRect();
      const x0 = Math.min(d.x, e.clientX) - r.left;
      const x1 = Math.max(d.x, e.clientX) - r.left;
      const y0 = Math.min(d.y, e.clientY) - r.top;
      const y1 = Math.max(d.y, e.clientY) - r.top;
      const ids: number[] = [];
      for (const p of this.screenArmies()) if (p.a.owner === this.api.cw.playerRealm && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) ids.push(p.a.id);
      if (ids.length) this.api.selectArmies(ids, d.shift);
      else if (!d.shift) this.api.clearSelection();
    });
    window.addEventListener('pointercancel', (e) => {
      this.touchPointers.delete(e.pointerId);
      if (this.drag?.pointerId === e.pointerId) this.drag = null;
      this.marquee.classList.add('hidden');
    });
  }

  private screenArmies(): Pos[] {
    const out: Pos[] = [];
    const sc = this.api.scene;
    for (const a of this.api.cw.armies.values()) {
      const rp = sc.armyRenderPos(a.id);
      if (!rp || !rp.visible) continue;
      const s = sc.project(rp.x, getTerrainHeight(rp.x, rp.z) + 5, rp.z);
      if (s.visible) out.push({ a, x: s.x, y: s.y });
    }
    return out;
  }

  private slot(key: string, make: () => HTMLElement): HTMLElement {
    let e = this.pool.get(key);
    if (!e) {
      e = make();
      this.pool.set(key, e);
      this.root.append(e);
    }
    this.used.add(key);
    if (e.style.display !== '') e.style.display = '';
    return e;
  }

  private place(e: HTMLElement, x: number, y: number): void {
    const transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    if (e.style.transform !== transform) e.style.transform = transform;
  }

  private armyPlate(a: Army, compact: boolean): HTMLElement {
    const cw = this.api.cw;
    const realm = a.owner >= 0 ? cw.realms.get(a.owner) : undefined;
    const color = a.isRebel || !realm ? 0x444444 : realm.color;
    const unitType = dominantUnit(a);
    const sig = `${a.id}|${armyTotal(a)}|${Math.round(a.organization * 20)}|${Math.round(a.morale * 20)}|${a.stance}|${unitType}|${this.api.sel.armies.includes(a.id)}|${a.locked}|${compact}|${a.name}|${realm?.banner?.pattern ?? ''}|${realm?.banner?.emblem ?? 0}`;
    const key = `army${a.id}`;
    const e = this.slot(key, () => {
      const d = div('counter');
      let touchTap = false;
      d.addEventListener('pointerdown', (ev) => { touchTap = ev.pointerType === 'touch'; });
      d.addEventListener('pointercancel', () => { touchTap = false; });
      d.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = Number(d.dataset.id);
        const ar = this.api.cw.armies.get(id);
        if (!ar) return;
        const additiveTouch = touchTap && ar.owner === this.api.cw.playerRealm && this.api.sel.kind === 'armies';
        touchTap = false;
        if (ar.owner === this.api.cw.playerRealm || ev.shiftKey) this.api.selectArmies([id], ev.shiftKey || additiveTouch);
        else this.api.selectArmies([id]);
      });
      d.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        const ar = this.api.cw.armies.get(Number(d.dataset.id));
        if (ar) this.api.focusOn(ar.x, ar.z, 120);
      });
      d.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        const ar = this.api.cw.armies.get(Number(d.dataset.id));
        if (ar && this.api.sel.armies.length && ar.owner !== this.api.cw.playerRealm) {
          ev.stopPropagation();
          this.api.send({ type: 'move', ids: this.api.sel.armies, x: ar.x, z: ar.z, append: false, mode: this.api.routeMode });
        }
      });
      return d;
    });
    if (e.dataset.id !== String(a.id)) e.dataset.id = String(a.id);
    if (e.dataset.sig !== sig) {
      e.dataset.sig = sig;
      e.className = `counter ${compact ? 'compact' : ''} ${this.api.sel.armies.includes(a.id) ? 'sel' : ''} ${a.owner === cw.playerRealm ? 'mine' : this.api.scene.isFriendlyRealm(a.owner) ? 'ally' : 'foe'} ${a.stance === 'rout' ? 'rout' : ''}`;
      e.style.setProperty('--c', hex(color));
      const crest = el('img', 'crest');
      crest.draggable = false;
      crest.src = crestDataUrl(a.isRebel || !realm ? color : realm.banner ?? color, a.isRebel ? 3 : realm?.emblem ?? 0, 40);
      const unitMark = icon(ARMY_UNIT_MARK[unitType], { size: compact ? 13 : 14, label: tt(`unit.${unitType}`) });
      unitMark.classList.add('unit-mark');
      const marks = div('cicons', unitMark);
      if (!compact) {
        marks.append(
          icon(COMMANDER_TITLE_MARK[a.commander.title] ?? 'army', { size: 10, label: a.commander.title }),
          icon(ARMY_STANCE_MARK[a.stance], { size: 10, label: a.stance }),
        );
        if (a.locked) marks.append(glyph('lock', 10));
      }
      e.replaceChildren(
        crest,
        div('cbody', div('cmen', fmtNum(armyTotal(a))), compact ? null : div('cname', armyName(a)), div('cbars', bar(a.organization, 'org'), bar(a.morale, 'mor'))),
        marks,
      );
    }
    return e;
  }

  update(): void {
    if (this.hidden) {
      if (this.root.style.display !== 'none') this.root.style.display = 'none';
      return;
    }
    if (this.root.style.display !== '') this.root.style.display = '';
    const cw = this.api.cw;
    const sc = this.api.scene;
    const dist = sc.controller.dist;
    this.used.clear();
    if (!cw.ready || sc.menuMode) {
      this.finish();
      return;
    }
    const showArmies = dist > 38 && dist < 1050;
    const compact = dist > 520;
    if (showArmies) {
      // cluster by screen proximity -> docked vertical stacks
      const list = this.screenArmies();
      const clusters: Pos[][] = [];
      for (const p of list) {
        const home = clusters.find((c) => c.some((q) => Math.abs(q.x - p.x) < (compact ? 52 : 88) && Math.abs(q.y - p.y) < 34));
        if (home) home.push(p);
        else clusters.push([p]);
      }
      let si = 0;
      for (const c of clusters) {
        if (c.length === 1) {
          const e = this.armyPlate(c[0]!.a, compact);
          this.place(e, c[0]!.x, c[0]!.y);
          if (e.style.zIndex !== '2') e.style.zIndex = '2';
          continue;
        }
        let cx = 0;
        let cy = 0;
        c.sort((p, q) => q.a.id - p.a.id);
        for (const p of c) {
          cx += p.x;
          cy += p.y;
        }
        cx /= c.length;
        cy /= c.length;
        const key = `stack${si++}`;
        const friendlyIds = playerArmyIdsInStack(c.map((p) => p.a), cw.playerRealm);
        // Rival-only stacks are map information, not command targets: never show lock/select controls
        // above them. Mixed stacks expose actions only for the player's own armies.
        if (friendlyIds.length > 0) {
          const stackId = friendlyIds.reduce((m, id) => Math.min(m, id), 1e9);
          const allLocked = friendlyIds.every((id) => cw.armies.get(id)?.locked) || this.lockedStacks.has(stackId);
          const sig = `${c.map((p) => p.a.id).join(',')}|${friendlyIds.join(',')}|${allLocked}`;
          const head = this.slot(key, () => div('stack'));
          if (head.dataset.sig !== sig) {
            head.dataset.sig = sig;
            head.replaceChildren(
              div('stack-head', labelled('merge', `${c.length}`),
                glyphButton(allLocked ? 'unlock' : 'lock', t('counters.lock'), () => {
                  if (allLocked) this.lockedStacks.delete(stackId);
                  else this.lockedStacks.add(stackId);
                  this.api.send({ type: 'lock', ids: friendlyIds, locked: !allLocked });
                }, 'lockbtn'),
                glyphButton('select', t('counters.selectAll'), () => this.api.selectArmies(friendlyIds), 'lockbtn'),
              ),
            );
          }
          this.place(head, cx, cy - (c.length - 1) * 16);
          if (head.style.zIndex !== '3') head.style.zIndex = '3';
        }
        // docked list: rendered as children plates positioned below the head
        let row = 0;
        for (const p of c) {
          const e = this.armyPlate(p.a, true);
          this.place(e, cx, cy - (c.length - 1) * 16 + 24 + row * 34 + 34);
          if (e.style.zIndex !== '3') e.style.zIndex = '3';
          row++;
        }
      }
    }
    // couriers / battles / sieges / settlements
    if (dist < 900) {
      for (const c of cw.couriers.values()) {
        if (c.owner !== cw.playerRealm && c.tradePartner !== cw.playerRealm) continue;
        const rp = sc.courierRenderPos(c.id);
        if (!rp) continue;
        const s = sc.project(rp.x, getTerrainHeight(rp.x, rp.z) + 4, rp.z);
        if (!s.visible) continue;
        const e = this.slot(`c${c.id}`, () => {
          const d = div('badge courier');
          d.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.api.selectEntity('courier', Number(d.dataset.id));
          });
          return d;
        });
        if (e.dataset.id !== String(c.id)) e.dataset.id = String(c.id);
        const sig = `${c.type}|${c.payload}|${Math.round(c.eta)}|${Math.round(c.risk * 100)}`;
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          e.replaceChildren(glyph(c.type === 'caravan' ? 'caravan' : PAYLOAD_ICON[c.payload], 12), span('eta', `${c.eta.toFixed(0)}d`), span('riskdot'));
          (e.querySelector('.riskdot') as HTMLElement).style.background = riskColor(c.risk);
        }
        this.place(e, s.x, s.y);
      }
    }
    for (const b of cw.battles.values()) {
      const s = sc.project(b.x, getTerrainHeight(b.x, b.z) + 7, b.z);
      if (!s.visible || dist > 1100) continue;
      const e = this.slot(`b${b.id}`, () => {
        const d = div('badge battle');
        d.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.api.selectEntity('battle', Number(d.dataset.id));
        });
        return d;
      });
      if (e.dataset.id !== String(b.id)) e.dataset.id = String(b.id);
      const tot = Math.max(1, b.attacker.strength + b.defender.strength);
      const a = b.attacker.strength / tot;
      const sig = `${Math.round(a * 100)}|${Math.round(((b.momentum + 1) / 2) * 90)}`;
      if (e.dataset.sig !== sig) {
        e.dataset.sig = sig;
        e.replaceChildren(glyph('sword', 12), div('b3', Object.assign(div('seg atk'), { style: `width:${Math.round(a * 100)}%` }), Object.assign(div('seg mom'), { style: `width:6%;left:${Math.round(((b.momentum + 1) / 2) * 90)}%` }), Object.assign(div('seg def'), { style: `width:${Math.round((1 - a) * 100)}%` })));
      }
      this.place(e, s.x, s.y);
    }
    for (const sg of cw.sieges.values()) {
      const g = this.api.geo().provinces[sg.province]!;
      const s = sc.project(g.x, getTerrainHeight(g.x, g.z) + 9, g.z);
      if (!s.visible || dist > 1100) continue;
      const e = this.slot(`s${sg.id}`, () => {
        const d = div('badge siege');
        d.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.api.selectEntity('siege', Number(d.dataset.id));
        });
        return d;
      });
      if (e.dataset.id !== String(sg.id)) e.dataset.id = String(sg.id);
      const sig = String(Math.round(sg.progress));
      if (e.dataset.sig !== sig) {
        e.dataset.sig = sig;
        e.replaceChildren(glyph('siege', 12), bar(sg.progress / 100, 'siege'), span('pc', `${sig}%`));
      }
      this.place(e, s.x, s.y);
    }
    if (dist < 700) {
      for (const g of this.api.geo().provinces) {
        if (g.settlement === 'none' || (g.settlement === 'village' && dist > 300)) continue;
        if (Math.hypot(g.x - sc.controller.focus.x, g.z - sc.controller.focus.z) > dist * 1.6) continue;
        const p = cw.provinces[g.id];
        if (!p) continue;
        const s = sc.project(g.x, getTerrainHeight(g.x, g.z) + 11 + (g.settlement === 'city' ? 3 : 0), g.z);
        if (!s.visible) continue;
        if (cw.sandbox.fogOfWar && !sc.isFriendlyRealm(p.owner) && !sc.fog.isVisible(g.x, g.z) && !sc.fog.explored[Math.floor((g.z / 1600) * 128) * 128 + Math.floor((g.x / 1600) * 128)]) continue;
        const realm = cw.realms.get(p.owner);
        const e = this.slot(`p${g.id}`, () => {
          const d = div('plate');
          d.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.api.selectProvince(Number(d.dataset.id));
          });
          return d;
        });
        if (e.dataset.id !== String(g.id)) e.dataset.id = String(g.id);
        const sig = `${g.name}|${g.settlement}|${p.owner}|${p.controller}|${p.siegeId}|${realm?.banner?.pattern ?? ''}|${realm?.banner?.emblem ?? 0}`;
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          const img = el('img', 'crest');
          img.draggable = false;
          img.src = crestDataUrl(realm?.banner ?? realm?.color ?? 0x777777, realm?.emblem ?? 0, 32);
          const settlementMark: IconName = g.settlement === 'city' ? 'city' : g.settlement === 'castle' ? 'fort' : 'farm';
          e.replaceChildren(img, icon(settlementMark, { size: 13, label: tt(`settlement.${g.settlement}`) }), span('pname', g.name));
          e.classList.toggle('city', g.settlement === 'city');
        }
        this.place(e, s.x, s.y);
      }
    }
    this.finish();
  }

  private finish(): void {
    for (const [k, e] of this.pool) {
      if (!this.used.has(k) && e.style.display !== 'none') e.style.display = 'none';
    }
  }
}
