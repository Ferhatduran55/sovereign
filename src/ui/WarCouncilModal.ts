/** War Council (Kurultay): doctrines with contextual modifiers, advantages/disadvantages, uncertainty ranges and risk probabilities. */
import type { CouncilSession } from '../shared/types/diplomacy';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { clamp } from '../shared/util/math';
import { bar, button, clear, div, el, span } from './dom';
import { closeButton, labelled } from './design/chrome';
import type { GameApi } from './GameApi';
import { TITLE_ICON } from './format';
import { doctrineLine } from './i18n-bindings';

export class WarCouncilModal {
  readonly root: HTMLElement;
  private box = div('modal council-modal');
  private session: CouncilSession | null = null;

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('overlay hidden', this.box);
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.append(this.root);
    onLanguageChange(() => this.render());
  }

  show(s: CouncilSession): void {
    this.session = s;
    this.root.classList.remove('hidden');
    this.render();
  }
  close(): void {
    this.root.classList.add('hidden');
    this.session = null;
  }

  private render(): void {
    clear(this.box);
    const s = this.session;
    if (!s) return;
    this.box.append(
      div('drawer-head', el('h2', '', t('council.title')), closeButton(() => this.close())),
      div('council-sub', t('council.context', { context: tt(`council.${s.context}`), army: s.armyName, target: s.targetName })),
      div('fog-meter', span('', t('council.uncertainty')), bar(s.uncertainty, 'fog'), span('', `±${Math.round(s.uncertainty * 25)}%`)),
      div('hint', t('council.help')),
    );
    const list = div('council-list');
    for (const o of s.options) {
      const lo = clamp(o.success - s.uncertainty * 0.25, 0, 1);
      const hi = clamp(o.success + s.uncertainty * 0.25, 0, 1);
      const mods = div('mods');
      for (const m of o.modifiers) mods.append(span(`mod ${m.value >= 0 ? 'pos' : 'neg'}`, `${tt(`mod.${m.key}`)} ${m.value >= 0 ? '+' : ''}${Math.round(m.value * 100)}%`));
      if (!o.modifiers.length) mods.append(span('mod', t('council.noMods')));
      const range = div('range', Object.assign(div('range-fill'), { style: `left:${Math.round(lo * 100)}%;width:${Math.max(2, Math.round((hi - lo) * 100))}%` }), Object.assign(div('range-mark'), { style: `left:${Math.round(o.success * 100)}%` }));
      const card = div(`doctrine ${o.loyal ? '' : 'rival'}`,
        div('d-head', el('h3', '', tt(`doctrine.${o.doctrine}.name`)), span('d-by', `${TITLE_ICON[o.proposerTitle] ?? 'crown'} ${o.proposer}${o.loyal ? '' : ` · ${t('council.rival')}`}`)),
        div('d-desc', tt(`doctrine.${o.doctrine}.desc`)),
        div('d-pc', div('pro', `＋ ${doctrineLine(o.doctrine, 'pro')}`), div('con', `－ ${doctrineLine(o.doctrine, 'con')}`)),
        mods,
        div('d-nums',
          div('dn', span('', t('council.success')), range, span('v', `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`)),
          div('dn', span('', t('council.risk')), bar(o.risk, 'risk'), span('v', `${Math.round(o.risk * 100)}%`)),
          div('dn', span('', t('council.reward')), bar(o.rewardHi, 'xp'), span('v', `${Math.round(o.rewardLo * 100)}–${Math.round(o.rewardHi * 100)}%`)),
        ),
        div('d-foot', o.cost > 0 ? labelled('coin', `${o.cost}`, { className: 'cost' }) : span('', ''), button(t('council.adopt'), () => {
          this.api.send({ type: 'councilChoose', sessionId: s.id, doctrine: o.doctrine });
          this.close();
        }, 'btn primary')),
      );
      list.append(card);
    }
    this.box.append(list);
  }
}
