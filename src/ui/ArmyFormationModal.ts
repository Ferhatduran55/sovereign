/** Streamlined 4-line battle array: slot cards (drag/click), presets, stat bars, auto-balance, split/merge and assembly. */
import { BATTLE_LINES, PRESETS } from '../shared/types/entities';
import type { Army, BattleLine, UnitSlot } from '../shared/types/entities';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { armyTotal, lineTotals } from '../engine/combat/ArmyTemplate';
import { CULTURE_BY_ID as CULTURE_PROFILE } from '../data/cultures';
import { UNIT_BY_ID as UNIT_STATS } from '../data/units';
import { fmtNum } from '../shared/util/math';
import { bar, button, clear, div, el, interactionGuard, span } from './dom';
import { iconButton, glyph, closeButton, labelled } from './design/chrome';
import type { GameApi } from './GameApi';
import { UNIT_ICON, armyName } from './format';

export class ArmyFormationModal {
  readonly root: HTMLElement;
  private box = div('modal formation-modal');
  private armyId = -1;
  private picked = new Set<number>();
  private dragSlot = -1;
  private unsub: (() => void) | null = null;
  private busy: () => boolean;
  private lastRender = 0;

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('overlay hidden', this.box);
    this.busy = interactionGuard(this.box);
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.append(this.root);
    onLanguageChange(() => this.render());
  }

  open(armyId: number): void {
    this.armyId = armyId;
    this.picked.clear();
    this.root.classList.remove('hidden');
    this.unsub?.();
    this.unsub = this.api.subscribe(() => {
      if (this.root.classList.contains('hidden') || this.busy() || performance.now() - this.lastRender < 600) return;
      this.render();
    });
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.unsub?.();
    this.unsub = null;
  }

  private card(a: Army, s: UnitSlot, culture: keyof typeof CULTURE_PROFILE): HTMLElement {
    const st = UNIT_STATS[s.type];
    const mine = a.owner === this.api.cw.playerRealm;
    const c = div(`slot-card ${this.picked.has(s.id) ? 'picked' : ''}`);
    c.draggable = mine;
    c.addEventListener('dragstart', () => (this.dragSlot = s.id));
    c.addEventListener('click', () => {
      if (this.picked.has(s.id)) this.picked.delete(s.id);
      else this.picked.add(s.id);
      this.render();
    });
    c.append(
      div('sc-top', span('sc-ic', UNIT_ICON[s.type]), div('sc-name', tt(`unitname.${culture}.${s.type}`)), span('sc-n', `${fmtNum(s.count)}/${fmtNum(s.maxCount)}`)),
      div('sc-bars', div('sc-b', glyph('sword', 11), bar(st.attack / 18, 'atk')), div('sc-b', glyph('shield', 11), bar(st.defense / 14, 'def')), div('sc-b', span('', '★'), bar(s.xp, 'xp'))),
    );
    return c;
  }

  private zone(a: Army, line: BattleLine, culture: keyof typeof CULTURE_PROFILE): HTMLElement {
    const z = div(`zone zone-${line}`, div('zone-title', t(`line.${line}` as 'line.center')));
    const slots = a.slots.filter((s) => s.line === line);
    for (const s of slots) z.append(this.card(a, s, culture));
    z.addEventListener('dragover', (e) => e.preventDefault());
    z.addEventListener('drop', (e) => {
      e.preventDefault();
      if (this.dragSlot >= 0) this.api.send({ type: 'moveSlot', id: a.id, slotId: this.dragSlot, line });
      this.dragSlot = -1;
    });
    z.addEventListener('click', (e) => {
      if (e.target !== z && !(e.target as HTMLElement).classList.contains('zone-title')) return;
      for (const id of this.picked) this.api.send({ type: 'moveSlot', id: a.id, slotId: id, line });
      this.picked.clear();
    });
    return z;
  }

  private render(): void {
    this.lastRender = performance.now();
    clear(this.box);
    const cw = this.api.cw;
    const a = cw.armies.get(this.armyId);
    if (!a) {
      this.close();
      return;
    }
    const realm = a.owner >= 0 ? cw.realms.get(a.owner) : undefined;
    const culture = realm?.culture ?? 'feudal';
    const mine = a.owner === cw.playerRealm;
    const tot = Math.max(1, armyTotal(a));
    const lt = lineTotals(a.slots);
    this.box.append(div('drawer-head', el('h2', '', `${t('formation.title')} — ${armyName(a)}`), closeButton(() => this.close())));
    const presets = div('preset-row');
    for (const p of PRESETS) presets.append(button(tt(`preset.${p}`), () => this.api.send({ type: 'preset', id: a.id, preset: p }), 'btn small'));
    presets.append(iconButton('stability', `${t('formation.autoBalance')}`, () => this.api.send({ type: 'autoBalance', id: a.id }), 'btn small primary'));
    if (mine) this.box.append(presets);
    const board = div('board', this.zone(a, 'vanguard', culture), div('board-mid', this.zone(a, 'left', culture), this.zone(a, 'center', culture), this.zone(a, 'right', culture)), this.zone(a, 'rear', culture));
    // stats
    let atk = 0;
    let def = 0;
    let ranged = 0;
    let mounted = 0;
    for (const s of a.slots) {
      const st = UNIT_STATS[s.type];
      atk += st.attack * s.count;
      def += st.defense * s.count;
      if (st.ranged) ranged += s.count;
      if (st.mounted) mounted += s.count;
    }
    const stats = div('fstats',
      div('fs', span('', t('formation.attack')), bar(atk / tot / 18, 'atk')),
      div('fs', span('', t('formation.defense')), bar(def / tot / 14, 'def')),
      div('fs', span('', t('formation.ranged')), bar(ranged / tot, 'xp')),
      div('fs', span('', t('formation.mounted')), bar(mounted / tot, 'mor')),
      div('fs', span('', t('formation.width')), div('width3', ...(['left', 'center', 'right'] as BattleLine[]).map((l) => span(`w w-${l}`, `${Math.round((lt[l] / tot) * 100)}%`)))),
      div('fs', span('', t('info.organization')), bar(a.organization, 'org')),
      div('fs', span('', t('info.supplies')), bar(a.supplies, 'sup')),
    );
    this.box.append(div('formation-body', board, stats));
    if (mine) {
      const near = [...cw.armies.values()].filter((x) => x.owner === a.owner && x.id !== a.id && x.battle < 0 && Math.hypot(x.x - a.x, x.z - a.z) < 45);
      const acts = div('actions',
        iconButton('close', `${t('formation.split')} (${this.picked.size})`, () => {
          if (armyTotal(a) < 2) {
            this.api.toast(t('formation.splitHint'), 'warn');
            return;
          }
          this.api.send({ type: 'split', id: a.id, slotIds: [...this.picked] });
          this.picked.clear();
        }, 'btn small'),
        iconButton('unrest', `${t('formation.merge')} (${near.length})`, () => {
          if (near.length) this.api.send({ type: 'merge', ids: [a.id, ...near.map((x) => x.id)] });
          else this.api.toast(t('formation.mergeHint'), 'warn');
        }, 'btn small'),
        iconButton('manpower', `${t('act.summon')}`, () => this.api.send({ type: 'summon', leadId: a.id, ids: [] }), 'btn small', t('act.summonTip')),
      );
      this.box.append(acts);
      const attached = [...cw.armies.values()].filter((x) => x.attachedTo === a.id || x.summonTo === a.id);
      if (attached.length) {
        const list = div('assembly', el('h4', '', t('formation.assembly')));
        for (const x of attached) list.append(div('multi-row', span('', `${armyName(x)} (${fmtNum(armyTotal(x))})`), labelled('manpower', x.attachedTo === a.id ? t('formation.joined') : t('formation.marching')), button('✕', () => this.api.send({ type: 'detach', ids: [x.id] }), 'btn tiny')));
        this.box.append(list);
      }
    }
    this.box.append(div('hint', t('formation.help')));
    void BATTLE_LINES;
  }
}
