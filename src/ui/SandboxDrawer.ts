/** Sandbox / modding drawer: resources, army spawning, fog toggle, province editor, global buffs, weather/season and forced treaties. */
import { UNIT_TYPES } from '../shared/types/entities';
import type { UnitType } from '../shared/types/entities';
import { SEASONS, WEATHER_KINDS } from '../shared/types/world';
import type { WeatherKind } from '../shared/types/world';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { button, checkbox, clear, div, el, field, select, slider } from './dom';
import type { GameApi } from './GameApi';

export class SandboxDrawer {
  readonly root: HTMLElement;
  private body = div('sandbox-body');
  private collapsed = true;
  private st = { unit: 'infantry' as UnitType, count: 400, realm: 0, weather: 'rain' as WeatherKind, region: -1, a: 0, b: 1, prosperity: 80, loyalty: 80, owner: 0 };

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('sandbox panel mobile-parchment hidden');
    parent.append(this.root);
    onLanguageChange(() => this.render());
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden') && !this.collapsed;
  }

  sync(): void {
    const enabled = this.api.cw.sandbox.enabled;
    this.root.classList.toggle('hidden', !enabled);
  }

  toggle(open?: boolean): void {
    this.collapsed = open === undefined ? !this.collapsed : !open;
    this.render();
  }

  render(): void {
    clear(this.root);
    const cw = this.api.cw;
    if (!cw.sandbox.enabled) return;
    this.root.append(div('sb-head', button(`${t('sandbox.title')} ${this.collapsed ? '▸' : '▾'}`, () => this.toggle(), 'btn small')));
    if (this.collapsed) return;
    const send = this.api.send.bind(this.api);
    const realms = [...cw.realms.values()].map((r) => ({ value: String(r.id), label: r.name }));
    const b = this.body;
    clear(b);
    b.append(
      el('h4', '', t('sandbox.resources')),
      div('row', button('+500', () => send({ type: 'sandbox', op: { op: 'addGold', amount: 500 } }), 'btn tiny'), button('+5000', () => send({ type: 'sandbox', op: { op: 'addGold', amount: 5000 } }), 'btn tiny'), button('+500 men', () => send({ type: 'sandbox', op: { op: 'addManpower', amount: 500 } }), 'btn tiny'), button('+5000 men', () => send({ type: 'sandbox', op: { op: 'addManpower', amount: 5000 } }), 'btn tiny')),
      checkbox(t('sandbox.fog'), cw.sandbox.fogOfWar, (v) => send({ type: 'sandbox', op: { op: 'toggleFog', value: v } })),
      el('h4', '', t('sandbox.spawn')),
      field(t('sandbox.unit'), select(UNIT_TYPES.map((u) => ({ value: u, label: tt(`unit.${u}`) })), this.st.unit, (v) => (this.st.unit = v))),
      field(t('sandbox.count'), slider(50, 2000, 50, this.st.count, (v) => (this.st.count = v))),
      field(t('sandbox.realm'), select(realms, String(this.st.realm), (v) => (this.st.realm = Number(v)))),
      button(t('sandbox.spawnHere'), () => {
        const f = this.api.scene.controller.focus;
        send({ type: 'sandbox', op: { op: 'spawnArmy', x: f.x, z: f.z, count: this.st.count, realm: this.st.realm, unit: this.st.unit } });
      }, 'btn small'),
      el('h4', '', t('sandbox.province')),
    );
    const pid = this.api.sel.province;
    if (pid >= 0) {
      const p = cw.provinces[pid];
      b.append(
        div('hint', `${this.api.geo().provinces[pid]?.name ?? ''}`),
        field(t('info.prosperity'), slider(0, 100, 1, Math.round(p?.prosperity ?? 50), (v) => (this.st.prosperity = v))),
        field(t('info.loyalty'), slider(0, 100, 1, Math.round(p?.loyalty ?? 50), (v) => (this.st.loyalty = v))),
        field(t('info.owner'), select(realms, String(p?.owner ?? 0), (v) => (this.st.owner = Number(v)))),
        div('row', button(t('sandbox.applyProsperity'), () => send({ type: 'sandbox', op: { op: 'editProvince', id: pid, prosperity: this.st.prosperity, loyalty: this.st.loyalty } }), 'btn tiny'), button(t('sandbox.applyOwner'), () => send({ type: 'sandbox', op: { op: 'editProvince', id: pid, owner: this.st.owner } }), 'btn tiny')),
      );
    } else b.append(div('hint', t('sandbox.selectProvince')));
    b.append(el('h4', '', t('sandbox.buffs')));
    for (const [key, label] of [['taxMul', 'sandbox.tax'], ['manpowerMul', 'sandbox.manpower'], ['speedMul', 'sandbox.speed'], ['moraleMul', 'sandbox.morale']] as const) {
      b.append(field(t(label), slider(0.25, 4, 0.25, cw.sandbox[key], (v) => send({ type: 'sandbox', op: { op: 'buff', key, value: v } }), (v) => `${v.toFixed(2)}x`)));
    }
    b.append(
      el('h4', '', t('sandbox.weather')),
      field(t('sandbox.region'), select([{ value: '-1', label: t('sandbox.allRegions') }, ...Array.from({ length: 16 }, (_, i) => ({ value: String(i), label: `#${i + 1}` }))], String(this.st.region), (v) => (this.st.region = Number(v)))),
      div('row wrap', ...WEATHER_KINDS.map((k) => button(tt(`weather.${k}`), () => {
        const regions = this.st.region < 0 ? Array.from({ length: 16 }, (_, i) => i) : [this.st.region];
        for (const r of regions) send({ type: 'sandbox', op: { op: 'weather', region: r, kind: k } });
      }, 'btn tiny'))),
      div('row wrap', ...SEASONS.map((s) => button(tt(`season.${s}`), () => send({ type: 'sandbox', op: { op: 'season', season: s } }), 'btn tiny'))),
      el('h4', '', t('sandbox.treaties')),
      field(t('sandbox.realmA'), select(realms, String(this.st.a), (v) => (this.st.a = Number(v)))),
      field(t('sandbox.realmB'), select(realms, String(this.st.b), (v) => (this.st.b = Number(v)))),
      div('row wrap', ...(['war', 'peace', 'alliance', 'nap', 'trade'] as const).map((k) => button(tt(`sbtreaty.${k}`), () => send({ type: 'sandbox', op: { op: 'treaty', a: this.st.a, b: this.st.b, kind: k } }), 'btn tiny'))),
    );
    this.root.append(b);
  }
}
