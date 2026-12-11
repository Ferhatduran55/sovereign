/** Main Menu, New Game customization wizard, Load screen entry and loading overlay. */
import {
  BANNER_BORDERS, BANNER_COLORS, BANNER_PATTERNS, DIFFICULTIES, EMBLEM_COLORS, EMBLEMS,
  MULTIPLAYER_VICTORY_PRESETS, PROVINCE_SCALES, VICTORY_KINDS, WORLD_TYPES, defaultNewGame, randomBanner,
} from '../shared/types/config';
import type { NewGameConfig } from '../shared/types/config';
import { CULTURES } from '../shared/types/world';
import { onLanguageChange, t, tt } from '../shared/i18n';
import { crestDataUrl } from '../render/assets/AssetFactory';
import { rollName } from '../shared/util/names';
import { button, checkbox, clear, div, el, field, hex, select, slider, span, textInput } from './dom';
import { repaintIcons } from './design/install';
import { icon } from './design/icons';
import { iconButton, glyphButton } from './design/chrome';
import type { PlainKey } from '../shared/i18n';
import { cultureDesc, victoryPresetLabel } from './i18n-bindings';

export interface MenuHandlers {
  newGame(cfg: NewGameConfig): void;
  hostGame(cfg: NewGameConfig): void;
  hostRemoteGame(cfg: NewGameConfig): void;
  openLoad(): void;
  openSettings(): void;
  openLanTest(): void;
  openLanGame(): void;
  openRemoteGame(): void;
  continueGame(): void;
  hasContinue(): Promise<boolean>;
}

type Screen = 'main' | 'new' | 'guide';

export class MainMenu {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private loading: HTMLElement;
  private screen: Screen = 'main';
  private cfg: NewGameConfig = defaultNewGame();
  private canContinue = false;

  constructor(parent: HTMLElement, private h: MenuHandlers) {
    this.root = div('menu-root');
    this.body = div('menu-body');
    this.loading = div('loading hidden');
    this.root.append(this.body, this.loading);
    parent.append(this.root);
    onLanguageChange(() => this.render());
    void this.refresh();
  }

  async refresh(): Promise<void> {
    this.canContinue = await this.h.hasContinue();
    this.render();
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.screen = 'main';
    void this.refresh();
  }
  hide(): void {
    this.root.classList.add('hidden');
  }

  setLoading(stage: string | null, pct = 0): void {
    if (stage === null) {
      this.loading.classList.add('hidden');
      return;
    }
    this.loading.classList.remove('hidden');
    clear(this.loading);
    const fill = div('fill');
    fill.style.width = `${Math.round(pct * 100)}%`;
    this.loading.append(el('h2', '', t('loading.title')), div('loading-stage', tt(`loading.${stage}`)), div('progress', fill));
  }

  private render(): void {
    clear(this.body);
    if (this.screen === 'main') this.renderMain();
    else if (this.screen === 'new') this.renderNew();
    else this.renderGuide();
    // legacy emoji that survived the migration are repainted as engraved glyphs, once per render
    repaintIcons(this.body);
  }

  private renderMain(): void {
    const box = div('menu-card');
    const mark = span('logo-mark');
    mark.append(icon('crown', { size: 46 }));
    box.append(div('logo', mark, div('logo-text', el('h1', '', t('app.title')), div('tagline', t('app.tagline')))));
    // A menu label is never parameterised, so the key type is narrowed to plain keys. Widening it to
    // any TKey would make this helper accept 'edict.timed' and render a literal '{d}' to the player.
    const mk = (key: PlainKey, fn: () => void, cls = 'btn big', disabled = false): HTMLElement => {
      const b = button(t(key), fn, cls);
      b.disabled = disabled;
      return b;
    };
    box.append(
      mk('menu.newGame', () => {
        this.screen = 'new';
        this.render();
      }, 'btn big primary'),
      mk('menu.continue', () => this.h.continueGame(), 'btn big', !this.canContinue),
      mk('menu.joinLan', () => this.h.openLanGame()),
      mk('menu.joinRemote', () => this.h.openRemoteGame()),
      mk('menu.lanTest', () => this.h.openLanTest()),
      mk('menu.load', () => this.h.openLoad()),
      mk('menu.settings', () => this.h.openSettings()),
      mk('menu.guide', () => {
        this.screen = 'guide';
        this.render();
      }),
      div('credits', t('menu.credits')),
    );
    this.body.append(box);
  }

  private renderGuide(): void {
    const box = div('menu-card wide');
    box.append(el('h2', '', t('guide.title')));
    const items = ['guide.1', 'guide.2', 'guide.3', 'guide.4', 'guide.5', 'guide.6', 'guide.7'] as const;
    const list = el('ul', 'guide');
    for (const k of items) list.append(el('li', '', t(k)));
    box.append(list, div('credits', t('menu.credits')), button(t('common.back'), () => {
      this.screen = 'main';
      this.render();
    }, 'btn primary'));
    this.body.append(box);
  }

  private renderNew(): void {
    const c = this.cfg;
    const box = div('menu-card wide wizard');
    box.append(el('h2', '', t('new.title')));
    const cols = div('wizard-cols');
    // kingdom
    const k = div('wizard-col');
    k.append(el('h3', '', t('new.kingdom')));
    const nameField = (label: string, val: string, set: (v: string) => void, kind: 'realm' | 'dynasty' | 'person' | 'city'): HTMLElement => {
      const inp = textInput(val, set);
      return field(label, div('roll-row', inp, glyphButton('dice', t('new.seed'), () => {
        const next = rollName(c.culture, kind);
        set(next);
        inp.value = next;
      }, 'btn small')));
    };
    k.append(
      nameField(t('new.kingdomName'), c.kingdomName, (v) => (c.kingdomName = v), 'realm'),
      nameField(t('new.dynasty'), c.dynastyName, (v) => (c.dynastyName = v), 'dynasty'),
      nameField(t('new.ruler'), c.rulerName, (v) => (c.rulerName = v), 'person'),
      nameField(t('new.capital'), c.capitalName, (v) => (c.capitalName = v), 'city'),
    );

    // Heraldry / Banner Designer
    const b = c.banner;
    const previewImg = el('img');
    previewImg.src = crestDataUrl(b, b.emblem, 96);
    const syncBanner = (): void => {
      c.bannerColor = b.primary;
      c.emblem = b.emblem;
      this.render();
    };
    const mkSwatches = (palette: readonly number[], current: number, onPick: (col: number) => void): HTMLElement => {
      const wrap = div('swatches');
      for (const col of palette) {
        const s = div(`swatch ${col === current ? 'active' : ''}`);
        s.style.background = hex(col);
        s.addEventListener('click', () => {
          onPick(col);
          syncBanner();
        });
        wrap.append(s);
      }
      return wrap;
    };
    const em = div('emblems');
    for (let i = 0; i < EMBLEMS.length; i++) {
      const img = el('img', `emblem ${i === b.emblem ? 'active' : ''}`);
      img.src = crestDataUrl({ ...b, emblem: i }, i, 48);
      img.addEventListener('click', () => {
        b.emblem = i;
        syncBanner();
      });
      em.append(img);
    }
    const designer = div('banner-designer',
      div('banner-preview', previewImg, iconButton('seal', `${t('new.rollFlag')}`, () => {
        c.banner = randomBanner();
        c.bannerColor = c.banner.primary;
        c.emblem = c.banner.emblem;
        this.render();
      }, 'btn small')),
      div('banner-controls',
        div('row tight',
          field(t('new.pattern'), select(BANNER_PATTERNS.map((p) => ({ value: p, label: tt(`pattern.${p}`) })), b.pattern, (v) => {
            b.pattern = v;
            syncBanner();
          })),
          field(t('new.border'), select(BANNER_BORDERS.map((bd) => ({ value: bd, label: tt(`border.${bd}`) })), b.border, (v) => {
            b.border = v;
            syncBanner();
          })),
        ),
        field(t('new.primaryColor'), mkSwatches(BANNER_COLORS, b.primary, (col) => (b.primary = col))),
        field(t('new.secondaryColor'), mkSwatches(BANNER_COLORS, b.secondary, (col) => (b.secondary = col))),
        field(t('new.emblemColor'), mkSwatches(EMBLEM_COLORS, b.emblemColor, (col) => (b.emblemColor = col))),
        field(t('new.emblem'), em),
      ),
    );
    k.append(div('field', span('field-label', t('new.banner')), designer));

    const cultures = div('cultures scroll');
    for (const cu of CULTURES) {
      const card = div(`culture ${cu === c.culture ? 'active' : ''}`, div('culture-name', tt(`culture.${cu}`)), div('culture-desc', cultureDesc(cu)));
      card.addEventListener('click', () => {
        c.culture = cu;
        c.kingdomName = rollName(cu, 'realm');
        c.dynastyName = rollName(cu, 'dynasty');
        c.rulerName = rollName(cu, 'person');
        c.capitalName = rollName(cu, 'city');
        this.render();
      });
      cultures.append(card);
    }
    k.append(div('field', span('field-label', t('new.culture')), cultures));
    // world
    const w = div('wizard-col');
    w.append(el('h3', '', t('new.world')));
    const seed = textInput(c.seed, (v) => (c.seed = v), 24);
    w.append(
      field(t('new.seed'), div('row tight', seed, glyphButton('dice', t('new.seed'), () => {
        c.seed = String(Math.floor(Math.random() * 900000 + 100000));
        seed.value = c.seed;
      }, 'btn small'))),
      field(t('new.worldType'), select(WORLD_TYPES.map((wt) => ({ value: wt, label: tt(`worldtype.${wt}`) })), c.worldType, (v) => (c.worldType = v))),
      field(t('new.provinceScale'), select(PROVINCE_SCALES.map((ps) => ({ value: ps, label: tt(`scale.${ps}`) })), c.provinceScale, (v) => (c.provinceScale = v))),
      field(t('new.waterRatio'), slider(0.2, 0.75, 0.05, c.waterRatio, (v) => (c.waterRatio = v), (v) => `${Math.round(v * 100)}%`)),
      field(t('new.riverDensity'), slider(0.3, 2.0, 0.1, c.riverDensity, (v) => (c.riverDensity = v), (v) => `${Math.round(v * 100)}%`)),
      field(t('new.lakeDensity'), slider(0.0, 2.0, 0.1, c.lakeDensity, (v) => (c.lakeDensity = v), (v) => `${Math.round(v * 100)}%`)),
      field(t('new.rivals'), slider(1, 7, 1, c.rivals, (v) => (c.rivals = v))),
      field(t('new.victory'), select(VICTORY_KINDS.map((v) => ({ value: v, label: tt(`victory.${v}`) })), c.victory, (v) => (c.victory = v))),
      div('multiplayer-victory-settings',
        el('h4', '', t('new.multiplayerVictory')),
        field(t('new.victoryPreset'), select((Object.keys(MULTIPLAYER_VICTORY_PRESETS) as (keyof typeof MULTIPLAYER_VICTORY_PRESETS)[])
          .map((preset) => ({ value: preset, label: victoryPresetLabel(preset) })),
        c.multiplayerVictory.targetPreset, (preset) => {
          c.multiplayerVictory.targetPreset = preset;
          c.multiplayerVictory.targetScore = MULTIPLAYER_VICTORY_PRESETS[preset];
          this.render();
        })),
        field(t('new.preparationYears'), slider(0, 30, 1, c.multiplayerVictory.preparationYears, (value) => { c.multiplayerVictory.preparationYears = value; })),
        field(t('new.targetScore'), slider(25, 200, 5, c.multiplayerVictory.targetScore, (value) => { c.multiplayerVictory.targetScore = value; })),
        field(t('new.allianceCooldownYears'), slider(0, 5, 0.5, c.multiplayerVictory.allianceCooldownYears, (value) => { c.multiplayerVictory.allianceCooldownYears = value; })),
      ),
      field(t('new.difficulty'), select(DIFFICULTIES.map((v) => ({ value: v, label: tt(`difficulty.${v}`) })), c.difficulty, (v) => (c.difficulty = v))),
      field(t('new.wealth'), slider(200, 2000, 50, c.startingWealth, (v) => (c.startingWealth = v))),
      field(t('new.development'), slider(1, 8, 1, c.startingDevelopment, (v) => (c.startingDevelopment = v))),
      field(t('new.cities'), slider(8, 60, 1, c.cityCount, (v) => (c.cityCount = v))),
      field(t('new.villages'), slider(1, 8, 1, c.villagesPerCity, (v) => (c.villagesPerCity = v))),
      checkbox(t('new.sandbox'), c.sandbox, (v) => (c.sandbox = v)),
      span('hint', t('new.provinceHint')),
    );
    cols.append(k, w);
    box.append(cols, div('row', button(t('common.back'), () => {
      this.screen = 'main';
      this.render();
    }), button(t('new.start'), () => this.h.newGame({ ...c, banner: { ...c.banner } }), 'btn big'),
    button(t('new.startHost'), () => this.h.hostGame({ ...c, banner: { ...c.banner } }), 'btn big'),
    button(t('new.startRemote'), () => this.h.hostRemoteGame({ ...c, banner: { ...c.banner } }), 'btn big primary')));
    this.body.append(box);
  }
}
