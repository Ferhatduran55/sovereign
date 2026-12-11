/** Touch-first parchment dock: mobile navigation, army orders, zoom, details and map overview. */
import { onLanguageChange, t } from '../shared/i18n';
import { button, div, span } from './dom';
import { icon } from './design/icons';
import type { IconName } from './design/icons';

type MobileNavKey = 'mobile.notifications' | 'mobile.diplomacy' | 'mobile.city' | 'mobile.management' | 'mobile.trade' | 'mobile.action';

export interface MobileControlHandlers {
  openNotifications(): void;
  openDiplomacy(): void;
  openCity(): void;
  openManagement(): void;
  openTrade(): void;
  openAction(): void;
  toggleOrderMode(): void;
  zoomIn(): void;
  zoomOut(): void;
  showDetails(): void;
  showMap(): void;
}

export class MobileControls {
  readonly root = div('mobile-controls mobile-dock panel mobile-parchment hidden');
  private moveButton = button('', () => this.handlers.toggleOrderMode(), 'mobile-control mobile-move');
  private zoomOutButton = button('−', () => this.handlers.zoomOut(), 'mobile-control mobile-zoom');
  private zoomInButton = button('+', () => this.handlers.zoomIn(), 'mobile-control mobile-zoom');
  private detailsButton = button('', () => this.handlers.showDetails(), 'mobile-control mobile-details');
  private mapButton = button('', () => this.handlers.showMap(), 'mobile-control mobile-map');
  private notificationsButton!: HTMLButtonElement;
  private notificationBadge = span('mobile-nav-badge hidden');
  private notificationCount = 0;
  private orderMode = false;

  constructor(parent: HTMLElement, private handlers: MobileControlHandlers) {
    this.root.setAttribute('role', 'toolbar');
    this.root.setAttribute('aria-label', t('mobile.controls'));
    this.notificationsButton = this.navButton('bell', 'mobile.notifications', () => handlers.openNotifications());
    this.notificationsButton.append(this.notificationBadge);
    const navigation = div('mobile-nav-row',
      this.notificationsButton,
      this.navButton('stability', 'mobile.diplomacy', () => handlers.openDiplomacy()),
      this.navButton('city', 'mobile.city', () => handlers.openCity()),
      this.navButton('crown', 'mobile.management', () => handlers.openManagement()),
      this.navButton('trade', 'mobile.trade', () => handlers.openTrade()),
      this.navButton('sword', 'mobile.action', () => handlers.openAction()),
    );
    const hint = span('mobile-controls-hint', t('mobile.gestures'));
    this.setNamedButton(this.detailsButton, 'city', t('mobile.details'));
    this.setNamedButton(this.mapButton, 'mapEye', t('mobile.showMap'));
    this.zoomOutButton.setAttribute('aria-label', t('mobile.zoomOut'));
    this.zoomOutButton.title = t('mobile.zoomOut');
    this.zoomInButton.setAttribute('aria-label', t('mobile.zoomIn'));
    this.zoomInButton.title = t('mobile.zoomIn');
    this.mapButton.setAttribute('aria-pressed', 'true');
    this.renderState();
    this.root.append(navigation, hint, div('mobile-controls-row', this.moveButton, this.zoomOutButton, this.zoomInButton, this.detailsButton, this.mapButton));
    parent.append(this.root);
    onLanguageChange(() => this.renderState());
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.setOrderMode(false);
    this.root.classList.add('hidden');
  }

  dispose(): void {
    this.root.remove();
  }

  setOrderMode(active: boolean): void {
    if (this.orderMode === active) return;
    this.orderMode = active;
    this.renderState();
  }

  setNotificationCount(count: number): void {
    const safeCount = Math.max(0, Math.floor(count));
    if (this.notificationCount === safeCount) return;
    this.notificationCount = safeCount;
    const visible = safeCount > 0;
    this.notificationBadge.classList.toggle('hidden', !visible);
    this.notificationBadge.textContent = visible ? String(Math.min(safeCount, 99)) : '';
    this.notificationsButton.setAttribute('aria-label', `${t('mobile.notifications')}${visible ? ` (${safeCount})` : ''}`);
  }

  private navButton(name: IconName, key: MobileNavKey, action: () => void): HTMLButtonElement {
    const label = t(key);
    const b = button('', action, 'mobile-nav-button');
    b.dataset.i18n = key;
    b.append(icon(name, { size: 20 }), span('mobile-nav-label', label));
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  }

  private setNamedButton(b: HTMLButtonElement, name: IconName, label: string): void {
    b.replaceChildren(icon(name, { size: 18 }), span('mobile-control-label', label));
    b.setAttribute('aria-label', label);
    b.title = label;
  }

  private renderState(): void {
    const moveLabel = t(this.orderMode ? 'mobile.cancelOrder' : 'mobile.move');
    this.setNamedButton(this.moveButton, this.orderMode ? 'close' : 'arrowRight', moveLabel);
    this.moveButton.setAttribute('aria-pressed', String(this.orderMode));
    this.moveButton.classList.toggle('active', this.orderMode);
    this.setNamedButton(this.detailsButton, 'city', t('mobile.details'));
    this.setNamedButton(this.mapButton, 'mapEye', t('mobile.showMap'));
    this.zoomOutButton.setAttribute('aria-label', t('mobile.zoomOut'));
    this.zoomOutButton.title = t('mobile.zoomOut');
    this.zoomInButton.setAttribute('aria-label', t('mobile.zoomIn'));
    this.zoomInButton.title = t('mobile.zoomIn');
    this.mapButton.setAttribute('aria-pressed', 'true');
    this.root.setAttribute('aria-label', t('mobile.controls'));
    const hint = this.root.querySelector('.mobile-controls-hint');
    if (hint) hint.textContent = t('mobile.gestures');
    this.root.querySelectorAll<HTMLButtonElement>('.mobile-nav-button').forEach((b) => {
      const key = b.dataset.i18n as MobileNavKey | undefined;
      const label = key ? t(key) : '';
      const text = b.querySelector<HTMLElement>('.mobile-nav-label');
      if (text && text.textContent !== label) text.textContent = label;
      b.setAttribute('aria-label', label);
      b.title = label;
    });
    this.notificationsButton.setAttribute('aria-label', `${t('mobile.notifications')}${this.notificationCount ? ` (${this.notificationCount})` : ''}`);
  }
}
