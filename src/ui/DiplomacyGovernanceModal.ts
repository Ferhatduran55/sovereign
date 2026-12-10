/** Diplomacy (wars, peace terms, treaties, coalitions, vassalization), Royal Court (ruler, heir, bailiffs) and Realm Edicts (Kararname). */
import { EDICT_DEFS, EDICT_PILLARS, aggregateEdicts } from '../data/edicts';
import type { DiplomacyAction, PeaceTerms } from '../shared/types/diplomacy';
import type { EdictEffects } from '../data/edicts';
import type { Character, DivanFocus } from '../shared/types/world';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { crestDataUrl } from '../render/assets/heraldry';
import { armyTotal } from '../engine/combat/ArmyTemplate';
import { fmtNum } from '../shared/util/math';
import { bar, button, checkbox, clear, div, el, field, interactionGuard, select, slider, span } from './dom';
import { iconButton, closeButton, chip, labelled, setLabelled, charIcon, headed } from './design/chrome';
import { bound, edictPro, edictCon } from './i18n-bindings';
import type { GameApi } from './GameApi';

export type DiploTab = 'diplomacy' | 'court' | 'edicts';

const FX_KEYS: (keyof EdictEffects)[] = ['manpowerMul', 'goldMul', 'taxMul', 'tradeMul', 'prosperityRegen', 'unrest', 'loyalty', 'moraleBonus', 'supplyMul', 'upkeepMul', 'stability'];

export class DiplomacyGovernanceModal {
  readonly root: HTMLElement;
  private box = div('modal diplo-modal');
  private tab: DiploTab = 'diplomacy';
  private target = -1;
  private terms: { provinces: Set<number>; tribute: number; vassalize: boolean } = { provinces: new Set(), tribute: 0, vassalize: false };
  private peaceOpen = false;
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

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(tab: DiploTab): void {
    this.tab = tab;
    this.root.classList.remove('hidden');
    this.unsub?.();
    this.unsub = this.api.subscribe(() => {
      if (this.isOpen && !this.peaceOpen && !this.busy() && performance.now() - this.lastRender > 800) this.render();
    });
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.unsub?.();
    this.unsub = null;
  }

  private render(): void {
    this.lastRender = performance.now();
    clear(this.box);
    const tabs = div('tabs');
    (['diplomacy', 'court', 'edicts'] as DiploTab[]).forEach((k) => tabs.append(button(t(`tab.${k}` as 'tab.diplomacy'), () => {
      this.tab = k;
      this.render();
    }, `tab ${this.tab === k ? 'active' : ''}`)));
    this.box.append(div('drawer-head', el('h2', '', t('tab.title')), closeButton(() => this.close())), tabs);
    const body = div('diplo-body');
    if (this.tab === 'diplomacy') this.renderDiplomacy(body);
    else if (this.tab === 'court') this.renderCourt(body);
    else this.renderEdicts(body);
    this.box.append(body);
  }

  /* ---------------------------------------------------------------- diplomacy */
  private status(a: number, b: number): string[] {
    const d = this.api.cw.diplomacy;
    const out: string[] = [];
    if (!d) return out;
    if (d.wars.some((w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)))) out.push('war');
    for (const tr of d.treaties) if ((tr.a === a && tr.b === b) || (tr.a === b && tr.b === a)) out.push(tr.kind);
    if (d.coalitions.some((c) => c.target === b && c.members.includes(a))) out.push('coalition');
    return out;
  }

  private renderDiplomacy(body: HTMLElement): void {
    const api = this.api;
    const cw = api.cw;
    const me = cw.playerRealm;
    const d = cw.diplomacy;
    if (!d) return;
    const offers = d.offers.filter((o) => o.to === me);
    if (offers.length) {
      const box = div('offers', el('h4', '', t('diplo.offers')));
      for (const o of offers) {
        const title = div('offer-title', `${cw.realms.get(o.from)?.name ?? '?'} — ${tt(`action.${o.action}`)}${o.terms && o.terms.provinces.length ? ` (${o.terms.provinces.length} ${t('diplo.provinces')})` : ''}`);
        const detail: string[] = [];
        if (o.terms) {
          const provinceNames = o.terms.provinces.map((id) => api.geo().provinces[id]?.name ?? `#${id + 1}`);
          if (provinceNames.length) detail.push(t('diplo.offerCede', { provinces: provinceNames.join(', ') }));
          const tribute = Math.round(o.terms.tribute);
          if (tribute > 0) detail.push(t('diplo.offerPay', { amount: fmtNum(tribute) }));
          else if (tribute < 0) detail.push(t('diplo.offerReceive', { amount: fmtNum(-tribute) }));
          if (o.terms.vassalize) detail.push(t('diplo.offerVassal'));
        }
        const description = div('offer-description', title, detail.length ? div('offer-terms', detail.join(' · ')) : '');
        box.append(div('offer-row', description,
          button(t('diplo.accept'), () => api.send({ type: 'answerOffer', id: o.id, accept: true }), 'btn small primary'),
          button(t('diplo.decline'), () => api.send({ type: 'answerOffer', id: o.id, accept: false }), 'btn small')));
      }
      body.append(box);
    }
    const list = div('realm-list');
    for (const r of cw.realms.values()) {
      if (r.id === me || !r.alive) continue;
      const rel = d.relations[me * cw.realms.size + r.id] ?? 0;
      const st = this.status(me, r.id);
      const img = el('img', 'crest');
      img.src = crestDataUrl(r.banner ?? r.color, r.emblem, 40);
      const row = div(`realm-row ${this.target === r.id ? 'sel' : ''}`, img, div('rr-main', div('rr-name', r.name), div('rr-chips', ...st.map((s) => span(`chip s-${s}`, tt(`status.${s}`)))), bar((rel + 100) / 200, rel >= 0 ? 'rel pos' : 'rel neg')), span('rr-rel', `${rel >= 0 ? '+' : ''}${Math.round(rel)}`));
      row.addEventListener('click', () => {
        this.target = r.id;
        this.peaceOpen = false;
        this.terms = { provinces: new Set(), tribute: 0, vassalize: false };
        this.render();
      });
      list.append(row);
    }
    const panel = div('diplo-panel');
    const target = cw.realms.get(this.target);
    if (!target || !target.alive) panel.append(div('hint', t('diplo.pick')));
    else {
      const st = this.status(me, target.id);
      const atWar = st.includes('war');
      let troops = 0;
      for (const a of cw.armies.values()) if (a.owner === target.id) troops += armyTotal(a);
      panel.append(
        el('h3', '', target.name),
        div('rr-sub', `${t('court.house', { name: target.dynasty })} · ${tt(`culture.${target.culture}`)}`),
        div('stat-grid', chip('diplomacy', `${target.provinceCount}`), chip('manpower', fmtNum(troops)), chip('prestige', fmtNum(target.score)), span('chip', `⚠ ${Math.round(d.infamy[target.id] ?? 0)} ${t('diplo.infamy')}`)),
      );
      const acts = div('diplo-actions');
      const act = (a: DiplomacyAction, enabled = true, cls = 'btn'): void => {
        const b = button(tt(`action.${a}`), () => {
          api.send({ type: 'diplomacy', action: a, target: target.id });
          api.sfx('click');
        }, cls, tt(`action.${a}.tip`));
        b.disabled = !enabled;
        acts.append(b);
      };
      const has = (k: string): boolean => st.includes(k);
      act('declareWar', !atWar && !has('truce') && !has('vassal'), 'btn danger');
      acts.append(Object.assign(button(tt('action.proposePeace'), () => {
        this.peaceOpen = !this.peaceOpen;
        this.render();
      }, 'btn'), { disabled: !atWar }));
      act('alliance', !atWar && !has('alliance'));
      act('coalition', true);
      act('trade', !atWar && !has('trade'));
      act('nap', !atWar && !has('nap'));
      act('vassalize', !atWar && !has('vassal'));
      act('breakTreaty', has('alliance') || has('nap') || has('trade') || has('vassal'));
      act('gift', cw.player ? cw.player.gold >= 100 : false);
      panel.append(acts);
      if (this.peaceOpen && atWar) panel.append(this.peaceBuilder(target.id));
    }
    body.append(div('diplo-cols', list, panel));
  }

  private peaceBuilder(target: number): HTMLElement {
    const api = this.api;
    const cw = api.cw;
    const geo = api.geo();
    const war = cw.diplomacy?.wars.find((w) => (w.attackers.includes(cw.playerRealm) && w.defenders.includes(target)) || (w.attackers.includes(target) && w.defenders.includes(cw.playerRealm)));
    const ws = war ? (war.attackers.includes(cw.playerRealm) ? war.warscore : -war.warscore) : 0;
    const box = div('peace', el('h4', '', t('diplo.peaceTerms')));
    const cand = cw.provinces.filter((p) => p.owner === target && p.controller === cw.playerRealm);
    const val = (id: number): number => 4 + (geo.provinces[id]!.settlement === 'city' ? 12 : geo.provinces[id]!.settlement === 'castle' ? 6 : 0) + 8;
    const list = div('peace-provs');
    if (!cand.length) list.append(div('hint', t('diplo.noOccupied')));
    for (const p of cand) {
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = this.terms.provinces.has(p.id);
      chk.addEventListener('change', () => {
        if (chk.checked) this.terms.provinces.add(p.id);
        else this.terms.provinces.delete(p.id);
        this.peaceOpen = true;
        this.refreshCost(costEl, ws);
      });
      list.append(el('label', 'check', chk, span('', `${geo.provinces[p.id]!.name} (${val(p.id)})`)));
    }
    const tr = el('input');
    tr.type = 'range';
    tr.min = '-300';
    tr.max = '300';
    tr.step = '25';
    tr.value = String(this.terms.tribute);
    const trOut = labelled('coin', `${this.terms.tribute}`);
    tr.addEventListener('input', () => {
      this.terms.tribute = Number(tr.value);
      setLabelled(trOut, 'coin', `${this.terms.tribute}`);
      this.refreshCost(costEl, ws);
    });
    const vz = el('input');
    vz.type = 'checkbox';
    vz.checked = this.terms.vassalize;
    vz.addEventListener('change', () => {
      this.terms.vassalize = vz.checked;
      this.refreshCost(costEl, ws);
    });
    const costEl = div('peace-cost');
    box.append(list, div('field', span('field-label', t('diplo.tribute')), div('slider', tr, trOut)), el('label', 'check', vz, span('', t('diplo.vassalize'))), costEl, button(t('diplo.sendPeace'), () => {
      const terms: PeaceTerms = { provinces: [...this.terms.provinces], tribute: this.terms.tribute, vassalize: this.terms.vassalize };
      api.send({ type: 'diplomacy', action: 'proposePeace', target, terms });
      this.peaceOpen = false;
      this.render();
    }, 'btn primary'));
    this.refreshCost(costEl, ws);
    return box;
  }

  private refreshCost(el0: HTMLElement, ws: number): void {
    const geo = this.api.geo();
    let cost = this.terms.tribute / 25 + (this.terms.vassalize ? 55 : 0);
    for (const id of this.terms.provinces) cost += 4 + (geo.provinces[id]!.settlement === 'city' ? 12 : geo.provinces[id]!.settlement === 'castle' ? 6 : 0) + 8;
    clear(el0);
    el0.append(span('', `${t('diplo.demand')}: ${Math.round(cost)}`), bar(Math.min(1, Math.max(0, cost) / 100), cost > ws + 15 ? 'risk' : 'xp'), span('', `${t('diplo.warscore')}: ${Math.round(ws)}`));
  }

  /* ---------------------------------------------------------------- court */
  private charCard(c: Character, label: string): HTMLElement {
    return div('char-card',
      div('char-head', charIcon(c.role), div('', div('char-name', c.name), div('char-role', `${label} · ${t('court.age', { n: c.age })}`))),
      div('char-traits', ...c.traits.map((tr) => span('chip', tt(`trait.${tr}`)))),
      div('char-stats', div('fs', span('', t('court.loyalty')), bar(c.loyalty / 100, 'loy')), div('fs', span('', t('court.authority')), bar(c.authority / 100, 'org')), div('fs', span('', t('court.martial')), bar(c.martial / 10, 'atk')), div('fs', span('', t('court.stewardship')), bar(c.stewardship / 10, 'xp')), div('fs', span('', t('court.diplomacy')), bar(c.diplomacy / 10, 'mor'))),
    );
  }

  private renderCourt(body: HTMLElement): void {
    const cw = this.api.cw;
    const r = cw.player;
    if (!r) return;
    const geo = this.api.geo();
    body.append(div('court-cols', this.charCard(r.ruler, t('court.ruler')), r.heir ? this.charCard(r.heir, t('court.heir')) : div('char-card', div('hint', t('court.noHeir')))));
    // Royal Divan & Vizier
    const dv = r.divan;
    const divanGeo = dv && dv.province >= 0 ? geo.provinces[dv.province] : undefined;
    body.append(headed('diplomacy', t('divan.title')));
    if (dv && divanGeo) {
      const hero = cw.armies.get(r.heroArmyId);
      const onSite = !!hero && Math.hypot(hero.x - divanGeo.x, hero.z - divanGeo.z) < 45;
      let focus: DivanFocus = dv.focus;
      let autoTax = dv.autoTax;
      let autoBuild = dv.autoBuild;
      let autoRecruit = dv.autoRecruit;
      let reserve = dv.budgetReserve;
      const seatBtn = iconButton('temple', `${t('divan.seat')}: ${divanGeo.name}`, () => {
        this.api.focusOn(divanGeo.x, divanGeo.z, 150);
        this.api.selectProvince(divanGeo.id);
      }, 'btn small');
      const foci: DivanFocus[] = ['balanced', 'economy', 'military', 'defense', 'stability'];
      const ctrl = div('char-card',
        div('row tight', seatBtn),
        field(t('divan.focus'), select(foci.map((f) => ({ value: f, label: tt(`divanfocus.${f}`) })), focus, (v) => (focus = v))),
        checkbox(t('divan.autoTax'), autoTax, (v) => (autoTax = v)),
        checkbox(t('divan.autoBuild'), autoBuild, (v) => (autoBuild = v)),
        checkbox(t('divan.autoRecruit'), autoRecruit, (v) => (autoRecruit = v)),
        field(t('divan.reserve'), slider(0, 1000, 50, reserve, (v) => (reserve = v))),
        iconButton(onSite ? 'shield' : 'march', t('divan.sendDirective'), () => {
          this.api.send({ type: 'setDivanDirective', focus, autoTax, autoBuild, autoRecruit, budgetReserve: reserve });
          this.api.sfx('horn');
        }, 'btn small primary'),
      );
      body.append(div('court-cols', dv.vizier ? this.charCard(dv.vizier, t('divan.vizier')) : div('char-card', div('hint', t('divan.none'))), ctrl));
    } else {
      body.append(div('hint', t('divan.none')));
    }
    body.append(el('h4', '', t('court.bailiffs')));
    if (!r.bailiffs.length) body.append(div('hint', bound('court.noBailiffs')));
    const list = div('bailiff-list');
    for (const b of r.bailiffs) {
      const row = div('bailiff-row', this.charCard(b, `${t('court.bailiff')} — ${geo.provinces[b.province]?.name ?? ''}`));
      row.addEventListener('click', () => {
        const g = geo.provinces[b.province];
        if (g) {
          this.api.focusOn(g.x, g.z, 150);
          this.api.selectProvince(b.province);
        }
      });
      list.append(row);
    }
    body.append(list);
    body.append(div('stat-grid', chip('stability', `${t('hud.stability')}: ${Math.round(r.stability)}`), chip('sword', `${t('court.exhaustion')}: ${Math.round(r.warExhaustion)}`), span('chip', `⭐ ${t('hud.prestige')}: ${Math.round(r.prestige)}`)));
  }

  /* ---------------------------------------------------------------- edicts */
  private renderEdicts(body: HTMLElement): void {
    const cw = this.api.cw;
    const r = cw.player;
    if (!r) return;
    const cols = div('pillars');
    for (const p of EDICT_PILLARS) {
      const col = div('pillar', el('h3', '', tt(`pillar.${p}`)));
      for (const def of EDICT_DEFS.filter((d) => d.pillar === p)) {
        const active = r.edicts.find((e) => e.id === def.id);
        const left = active && active.until >= 0 ? Math.max(0, Math.round((active.until - cw.tick) / 10)) : -1;
        const card = div(`edict ${active ? 'active' : ''}`,
          div('e-head', el('h4', '', tt(`edict.${def.id}.name`)), span('chip', def.duration < 0 ? t('edict.toggle') : t('edict.timed', { d: def.duration }))),
          div('e-desc', tt(`edict.${def.id}.desc`)),
          // derived from def.effects, so "+50% manpower" cannot disagree with manpowerMul: 0.5
          div('pro', `＋ ${edictPro(def.id)}`),
          div('con', `－ ${edictCon(def.id)}`),
          div('e-foot', labelled('coin', `${def.cost}`, { className: 'cost' }), active && left >= 0 ? span('chip', t('edict.left', { d: left })) : null,
            button(active ? t('edict.revoke') : t('edict.enact'), () => this.api.send({ type: 'edict', id: def.id, enable: !active }), `btn small ${active ? '' : 'primary'}`)),
        );
        col.append(card);
      }
      cols.append(col);
    }
    body.append(cols);
    const fx = aggregateEdicts(r.edicts);
    const sum = div('fx-summary', el('h4', '', t('edict.net')));
    let any = false;
    for (const k of FX_KEYS) {
      if (Math.abs(fx[k]) < 0.0001) continue;
      any = true;
      sum.append(span(`chip ${fx[k] > 0 === (k !== 'unrest' && k !== 'upkeepMul') ? 'pos' : 'neg'}`, `${tt(`fx.${k}`)} ${fx[k] > 0 ? '+' : ''}${Math.abs(fx[k]) < 0.2 ? fx[k].toFixed(3) : Math.round(fx[k] * 100) + '%'}`));
    }
    if (!any) sum.append(div('hint', t('edict.none')));
    body.append(sum);
  }
}
