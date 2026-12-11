/** Pause menu (Esc), Save/Load dialog and the Settings panel (Graphics / Audio / Interface / Language). */
import { QUALITY_PRESETS } from '../shared/types/config';
import type { QualityPreset, SettingsConfig } from '../shared/types/config';
import type { SaveGame } from '../shared/types/protocol';
import { getLanguage, onLanguageChange, t, tt } from '../shared/i18n';
import type { SaveStore } from '../shared/types/save';
import { button, checkbox, clear, div, el, field, select, slider, span, textInput } from './dom';

type Tab = 'graphics' | 'audio' | 'interface';

export class SettingsPanel {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private tab: Tab = 'graphics';

  constructor(parent: HTMLElement, private get: () => SettingsConfig, private apply: (s: SettingsConfig) => void) {
    this.root = div('overlay settings-overlay hidden');
    this.body = div('settings-body');
    this.root.append(div('modal settings-modal', this.body));
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.append(this.root);
    onLanguageChange(() => this.render());
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.render();
  }
  close(): void {
    this.root.classList.add('hidden');
  }
  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  private set<K extends keyof SettingsConfig>(k: K, v: SettingsConfig[K]): void {
    this.apply({ ...this.get(), [k]: v });
  }

  private preset(p: QualityPreset): void {
    const table: Record<QualityPreset, Partial<SettingsConfig>> = {
      low: { shadows: false, weatherDensity: 0.25, terrainDetail: 1, pixelRatio: 0.75, clouds: false },
      medium: { shadows: true, weatherDensity: 0.5, terrainDetail: 2, pixelRatio: 1, clouds: true },
      high: { shadows: true, weatherDensity: 0.7, terrainDetail: 2, pixelRatio: 1, clouds: true },
      ultra: { shadows: true, weatherDensity: 1, terrainDetail: 3, pixelRatio: 1.25, clouds: true },
    };
    this.apply({ ...this.get(), ...table[p], quality: p });
    this.render();
  }

  render(): void {
    clear(this.body);
    const s = this.get();
    const tabs = div('tabs');
    (['graphics', 'audio', 'interface'] as Tab[]).forEach((k) => {
      tabs.append(button(t(`settings.tab.${k}` as 'settings.tab.graphics'), () => {
        this.tab = k;
        this.render();
      }, `tab ${this.tab === k ? 'active' : ''}`));
    });
    this.body.append(el('h2', '', t('settings.title')), tabs);
    const pane = div('pane');
    if (this.tab === 'graphics') {
      pane.append(
        field(t('settings.quality'), select(QUALITY_PRESETS.map((q) => ({ value: q, label: tt(`quality.${q}`) })), s.quality, (v) => this.preset(v))),
        checkbox(t('settings.shadows'), s.shadows, (v) => this.set('shadows', v)),
        field(t('settings.weatherDensity'), slider(0, 1, 0.05, s.weatherDensity, (v) => this.set('weatherDensity', v), (v) => `${Math.round(v * 100)}%`)),
        checkbox(t('settings.clouds'), s.clouds, (v) => this.set('clouds', v)),
        field(t('settings.terrainDetail'), slider(1, 3, 1, s.terrainDetail, (v) => this.set('terrainDetail', v as 1 | 2 | 3), (v) => tt(`detail.${v}`))),
        field(t('settings.fpsCap'), select([{ value: '0', label: t('settings.uncapped') }, { value: '30', label: '30' }, { value: '60', label: '60' }], String(s.fpsCap), (v) => this.set('fpsCap', Number(v) as 0 | 30 | 60))),
        field(t('settings.pixelRatio'), slider(0.5, 2, 0.05, s.pixelRatio, (v) => this.set('pixelRatio', v), (v) => `${v.toFixed(2)}x`)),
        span('hint', t('settings.terrainHint')),
      );
    } else if (this.tab === 'audio') {
      pane.append(
        field(t('settings.master'), slider(0, 1, 0.05, s.master, (v) => this.set('master', v), (v) => `${Math.round(v * 100)}%`)),
        field(t('settings.ambient'), slider(0, 1, 0.05, s.ambient, (v) => this.set('ambient', v), (v) => `${Math.round(v * 100)}%`)),
        field(t('settings.sfx'), slider(0, 1, 0.05, s.sfx, (v) => this.set('sfx', v), (v) => `${Math.round(v * 100)}%`)),
        checkbox(t('settings.mute'), s.mute, (v) => this.set('mute', v)),
      );
    } else {
      pane.append(
        field(t('settings.language'), select([{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }], getLanguage(), (v) => {
          this.set('language', v);
          this.render();
        })),
        field(t('settings.uiScale'), slider(0.85, 1.25, 0.05, s.uiScale, (v) => this.set('uiScale', v), (v) => `${Math.round(v * 100)}%`)),
        checkbox(t('settings.edgePan'), s.edgePan, (v) => this.set('edgePan', v)),
        field(t('settings.camSensitivity'), slider(0.4, 2, 0.05, s.camSensitivity, (v) => this.set('camSensitivity', v), (v) => `${v.toFixed(2)}x`)),
        div('keys', el('h3', '', t('settings.hotkeys')), ...(['hk.pan', 'hk.rotate', 'hk.zoom', 'hk.select', 'hk.order', 'hk.pause', 'hk.groups', 'hk.pause_menu'] as const).map((k) => div('key-row', t(k)))),
      );
    }
    this.body.append(pane, div('row', button(t('common.close'), () => this.close(), 'btn primary')));
  }
}

export interface SaveLoadHandlers {
  requestSave(name: string): Promise<void>;
  loadSave(save: SaveGame): void;
  exportCurrent(): Promise<void>;
  canSave: boolean;
}

export class SaveLoadPanel {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private mode: 'save' | 'load' = 'load';
  private nameInput = '';

  constructor(parent: HTMLElement, private saves: SaveStore, private h: SaveLoadHandlers) {
    this.root = div('overlay saveload-overlay hidden');
    this.body = div('modal saveload-modal');
    this.root.append(this.body);
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.append(this.root);
    onLanguageChange(() => {
      if (!this.root.classList.contains('hidden')) void this.render();
    });
  }

  open(mode: 'save' | 'load'): void {
    this.mode = mode;
    this.root.classList.remove('hidden');
    void this.render();
  }
  close(): void {
    this.root.classList.add('hidden');
  }

  async render(): Promise<void> {
    const slots = await this.saves.list();
    clear(this.body);
    this.body.append(el('h2', '', t(this.mode === 'save' ? 'save.titleSave' : 'save.titleLoad')));
    if (this.mode === 'save' && this.h.canSave) {
      const input = textInput(this.nameInput || t('save.defaultName'), (v) => (this.nameInput = v), 40);
      this.body.append(div('row', input, button(t('save.saveNew'), async () => {
        await this.h.requestSave(input.value || t('save.defaultName'));
        await this.render();
      }, 'btn primary')));
    }
    const list = div('slot-list');
    if (slots.length === 0) list.append(div('hint', t('save.empty')));
    for (const s of slots) {
      const row = div('slot', div('slot-main', span('slot-name', s.name), span('slot-meta', `${s.kingdom} · ${new Date(s.timestamp).toLocaleString(getLanguage() === 'tr' ? 'tr-TR' : 'en-GB')} · ${t('save.seed')} ${s.seed}`)));
      const actions = div('slot-actions');
      if (this.mode === 'save' && this.h.canSave) {
        actions.append(button(t('save.overwrite'), async () => {
          await this.h.requestSave(s.name);
          await this.render();
        }, 'btn'));
      } else {
        actions.append(button(t('save.load'), async () => {
          const data = await this.saves.load(s.id);
          if (data) {
            this.close();
            this.h.loadSave(data);
          }
        }, 'btn primary'));
      }
      actions.append(button(t('save.delete'), async () => {
        await this.saves.remove(s.id);
        await this.render();
      }, 'btn danger'));
      row.append(actions);
      list.append(row);
    }
    this.body.append(list);
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.style.display = 'none';
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const data = await this.saves.importJson(f);
        this.close();
        this.h.loadSave(data);
      } catch {
        this.body.append(div('error', t('save.importFailed')));
      }
    });
    const row = div('row', button(t('save.import'), () => file.click(), 'btn'), file);
    if (this.h.canSave) row.append(button(t('save.export'), () => void this.h.exportCurrent(), 'btn'));
    row.append(button(t('common.close'), () => this.close(), 'btn primary'));
    this.body.append(row);
  }
}

export interface PauseHandlers {
  resume(): void;
  openSave(): void;
  openLoad(): void;
  openLanSession(): void;
  openSandbox(): void;
  openSettings(): void;
  toMenu(): void;
  sandboxEnabled(): boolean;
}

export class PauseMenu {
  readonly root: HTMLElement;
  private box: HTMLElement;

  constructor(parent: HTMLElement, private h: PauseHandlers) {
    this.root = div('overlay pause-overlay hidden');
    this.box = div('modal pause-modal');
    this.root.append(this.box);
    parent.append(this.root);
    onLanguageChange(() => this.render());
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }
  show(): void {
    this.root.classList.remove('hidden');
    this.render();
  }
  hide(): void {
    this.root.classList.add('hidden');
  }
  toggle(): void {
    if (this.isOpen) {
      this.hide();
      this.h.resume();
    } else this.show();
  }

  private render(): void {
    clear(this.box);
    this.box.append(el('h2', '', t('pause.title')));
    const mk = (label: string, fn: () => void, cls = 'btn big'): HTMLElement => button(label, () => {
      fn();
    }, cls);
    this.box.append(
      mk(t('pause.resume'), () => {
        this.hide();
        this.h.resume();
      }, 'btn big primary'),
      mk(t('pause.save'), () => this.h.openSave()),
      mk(t('pause.load'), () => this.h.openLoad()),
      mk(t('pause.lanSession'), () => this.h.openLanSession()),
    );
    if (this.h.sandboxEnabled()) this.box.append(mk(t('pause.sandbox'), () => {
      this.hide();
      this.h.openSandbox();
    }));
    this.box.append(mk(t('pause.settings'), () => this.h.openSettings()), mk(t('pause.toMenu'), () => {
      this.hide();
      this.h.toMenu();
    }, 'btn big danger'));
  }
}
