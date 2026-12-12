/** Game shell: boots the renderer, simulation worker, UI, input and save/load flows. */
import SimWorkerCtor from '../engine/sim/workerEntry?worker&inline';
import { setLanguage, t, tt } from '../shared/i18n';
import type { SettingsConfig, NewGameConfig } from '../shared/types/config';
import type { RouteMode } from '../shared/types/entities';
import type { Severity } from '../shared/types/events';
import type { CouncilContext } from '../shared/types/diplomacy';
import type { Command, SaveGame, WorkerMessage } from '../shared/types/protocol';
import type { GuestGameplayCommand, GuestResumeCredential } from '../shared/types/session';
import { WORLD_SIZE } from '../shared/types/world';
import type { GeometryPacket } from '../shared/types/world';
import { SoundEngine } from '../render/audio/SoundEngine';
import type { SfxName } from '../render/audio/SoundEngine';
import { fromPacket, generateWorld, toPacket } from '../engine/map/WorldGenerator';
import type { GeoCore } from '../engine/map/WorldGenerator';
import { ClientWorld } from '../engine/bridge/ClientWorld';
import { projectGeometryForGuest } from '../engine/bridge/GuestStateProjection';
import { createUiStore } from '../ui/state/uiState';
import { courierFocusPoint, NO_SELECTION, ownArmyIds, pruneSelection, resolveArmySelection, resolveEntitySelection, resolveProvinceSelection } from './input/selection';
import type { SelectionWorld } from './input/selection';
import { resolveHotkey } from './hotkeys';
import type { HotkeyResult } from './hotkeys';
import { RenderInitError, SceneManager } from '../render/scene/SceneManager';
import type { PickHit } from '../render/scene/SceneManager';
import { hashString } from '../shared/util/math';
import { SaveManager } from './SaveManager';
import { LanDataChannel } from './multiplayer/LanDataChannel';
import { HostGameSessionClient } from './multiplayer/HostGameSessionClient';
import { AdaptivePacingController } from './multiplayer/AdaptivePacingController';
import { ADAPTIVE_PACING_EVALUATION_INTERVAL_MS } from './multiplayer/adaptivePacing';
import { SESSION_QUALITY_POLL_INTERVAL_MS } from '../shared/types/sessionControl';
import type { HostGameSessionEvent } from './multiplayer/HostGameSessionClient';
import { GuestGameSessionClient } from './multiplayer/GuestGameSessionClient';
import { FirebaseRemoteGameSession } from './multiplayer/firebase/FirebaseRemoteGameSession';
import { guestResumeIdentity } from './multiplayer/GuestIdentityStore';
import type { GuestGameSessionEvent } from './multiplayer/GuestGameSessionClient';
import { LanGameSessionPanel } from '../ui/LanGameSessionPanel';
import type { LanGameRole } from '../ui/LanGameSessionPanel';
import type { LanGameSessionLink, LanLinkState } from '../shared/types/multiplayer';
import type { SessionLobbyState } from '../shared/types/worldState';
import { FirebaseRemoteGameSessionPanel } from '../ui/FirebaseRemoteGameSessionPanel';
import { ArmyFormationModal } from '../ui/ArmyFormationModal';
import { DiplomacyGovernanceModal } from '../ui/DiplomacyGovernanceModal';
import { div, button, span } from '../ui/dom';
import type { GameApi, ModalName, Selection } from '../ui/GameApi';
import { armyName } from '../ui/format';
import { HudOverlay } from '../ui/HudOverlay';
import { InfoBoxPanel } from '../ui/InfoBoxPanel';
import { MainMenu } from '../ui/MainMenu';
import { LanConnectionTestPanel } from '../ui/LanConnectionTestPanel';
import { MapCounters } from '../ui/MapCounters';
import { MobileControls } from '../ui/MobileControls';
import { PauseMenu, SaveLoadPanel, SettingsPanel } from '../ui/PauseAndSettings';
import { isWebglFailure, renderFatalScreen } from '../ui/FatalScreen';
import { SandboxDrawer } from '../ui/SandboxDrawer';
import { TimelapsePlayer } from '../ui/TimelapsePlayer';
import { WarCouncilModal } from '../ui/WarCouncilModal';

type State = 'menu' | 'loading' | 'playing';

const MULTIPLAYER_AUTOSAVE_INTERVAL_MS = 5 * 60 * 1000;
const MOBILE_ZOOM_FACTOR = 0.82;

function consumeRemoteInviteFromLocation(): string | null {
  try {
    const url = new URL(window.location.href);
    const invite = url.searchParams.get('join');
    if (invite === null) return null;
    url.searchParams.delete('join');
    window.history.replaceState(window.history.state, '', url.toString());
    return invite;
  } catch {
    return null;
  }
}

function guestGameplayCommand(command: Command): GuestGameplayCommand | null {
  switch (command.type) {
    case 'init': case 'load': case 'setSpeed': case 'setPaused': case 'save': case 'sandbox':
      return null;
    default:
      return command;
  }
}

export interface GameHandle {
  dispose(): void;
}

/**
 * Boot the game shell into `container`.
 *
 * This function never throws for the "this device cannot run the game" class of failures. It used to:
 * `new Game()` raised `Error creating WebGL context`, React unmounted an empty tree, and the player
 * saw a single flat colour with no text at all. Anything that fails here is now reported on screen.
 */
export function startGame(container: HTMLElement): GameHandle {
  try {
    const g = new Game(container);
    return { dispose: () => g.dispose() };
  } catch (e) {
    container.textContent = '';
    const webgl = e instanceof RenderInitError || isWebglFailure(e);
    renderFatalScreen(container, { kind: webgl ? 'webgl' : 'generic', detail: (e as Error)?.message ?? String(e) });
    console.error('[boot] game failed to start:', e);
    return { dispose: () => container.replaceChildren() };
  }
}

class Game {
  private host = div('game-root');
  private sceneHost = div('scene-host');
  private ui = div('ui-root');
  private saves = new SaveManager();
  private sound = new SoundEngine();
  private settings!: SettingsConfig;
  private worker: Worker | null = null;
  private cw = new ClientWorld();
  private scene!: SceneManager;
  private disposed = false;
  private frameFailureShown = false;
  private geo: GeoCore | null = null;
  private geometryBaseline: Pick<GeometryPacket, 'provinces' | 'roads' | 'bridges'> | null = null;
  private menuGeo: GeoCore | null = null;
  private state: State = 'menu';
  private listeners = new Set<() => void>();
  private sel: Selection = { kind: 'none', armies: [], province: -1, id: -1 };
  private routeMode: RouteMode = 'fastest';
  private pending = new Map<number, (s: SaveGame) => void>();
  private reqId = 1;
  private extras: SaveGame['client'] = null;
  private victoryShown = false;
  private wasPaused = false;
  private acc = 0;
  private lastHover = 0;
  private lastClick = { x: -99, y: -99, t: 0, i: 0 };
  private autosave = 0;
  private hostAutosaveTimer = 0;
  private hostAutosavePromise: Promise<boolean> | null = null;
  private disambig = div('disambig hidden');
  private api!: GameApi;
  private uiState = createUiStore();
  private menu!: MainMenu;
  private lanTest: LanConnectionTestPanel | null = null;
  private lanGame: LanGameSessionPanel | null = null;
  private remoteGame: FirebaseRemoteGameSessionPanel | null = null;
  private hostSessionClient: HostGameSessionClient | null = null;
  private guestSessionClient: GuestGameSessionClient | null = null;
  private readonly adaptivePacing = new AdaptivePacingController();
  private pacingTimer: number | null = null;
  private lastAppliedSpeed: number | null = null;
  private guestView = false;
  private pendingHostTransport: 'lan' | 'remote' | null = null;
  private hostResumeSessionId: string | null = null;
  private settingsPanel!: SettingsPanel;
  private saveLoad!: SaveLoadPanel;
  private pause!: PauseMenu;
  private hud!: HudOverlay;
  private info!: InfoBoxPanel;
  private counters!: MapCounters;
  private mobileControls!: MobileControls;
  private mobileOrderTargeting = false;
  private formation!: ArmyFormationModal;
  private council!: WarCouncilModal;
  private diplo!: DiplomacyGovernanceModal;
  private sandbox!: SandboxDrawer;
  private timelapse!: TimelapsePlayer;
  private cleanup: (() => void)[] = [];

  constructor(container: HTMLElement) {
    try {
      this.boot(container);
    } catch (e) {
      // A half-built shell is worse than no shell: it leaves a canvas, a render loop and an audio
      // context behind while the player sees nothing. Tear down whatever was created, then rethrow.
      this.dispose();
      throw e;
    }
  }

  private boot(container: HTMLElement): void {
    this.settings = this.saves.loadSettings();
    setLanguage(this.settings.language);
    container.append(this.host);
    this.host.append(this.sceneHost, this.ui);
    this.applyUiScale();
    // A machine without WebGL must not end up as a blank page: the constructor throws a typed
    // RenderInitError, the host turns it into a readable message, and nothing else boots.
    this.scene = new SceneManager(this.sceneHost, this.settings);
    const self = this;
    this.api = {
      cw: this.cw,
      scene: this.scene,
      geo: () => self.geo!,
      settings: () => self.settings,
      send: (c) => self.send(c),
      guestView: () => self.guestView,
      sel: this.sel,
      get routeMode(): RouteMode {
        return self.routeMode;
      },
      setRouteMode: (m) => {
        self.routeMode = m;
        self.notify();
      },
      selectArmies: (ids, add) => self.selectArmies(ids, add),
      selectProvince: (id) => self.selectProvince(id),
      selectEntity: (k, id) => self.selectEntity(k, id),
      clearSelection: () => self.clearSelection(),
      toast: (text, sev) => self.hud.toast(text, sev),
      sfx: (n) => self.sfx(n),
      openModal: (m, arg) => self.openModal(m, arg),
      closeModal: () => self.closeModals(),
      focusOn: (x, z, d) => self.scene.controller.moveTo(x, z, d),
      subscribe: (fn) => {
        self.listeners.add(fn);
        return () => self.listeners.delete(fn);
      },
      openCouncil: (c, a, tgt) => self.send({ type: 'councilOpen', context: c as CouncilContext, armyId: a, targetId: tgt }),
      setPaused: (p) => self.send({ type: 'setPaused', paused: p }),
      openPause: () => self.openPause(),
      ui: this.uiState,
    } as GameApi;
    this.saveLoad = new SaveLoadPanel(this.ui, this.saves, {
      requestSave: (name) => this.saveNamed(name),
      loadSave: (s) => this.loadSave(s),
      exportCurrent: async () => this.saves.exportJson(await this.requestSave('export')),
      get canSave(): boolean {
        return self.state === 'playing' && !self.guestView;
      },
    });
    this.settingsPanel = new SettingsPanel(this.ui, () => this.settings, (s) => this.applySettings(s));
    this.lanTest = new LanConnectionTestPanel(this.ui, {
      createHost: (onEvent) => LanDataChannel.createHost(onEvent),
      createGuest: (offer, onEvent) => LanDataChannel.createGuest(offer, onEvent),
    });
    this.lanGame = new LanGameSessionPanel(this.ui, {
      createHost: (onEvent, sessionId, iceServers) => LanDataChannel.createHost(onEvent, sessionId, iceServers),
      createGuest: (offer, onEvent, iceServers) => LanDataChannel.createGuest(offer, onEvent, iceServers),
    }, {
      attach: (role, link, identity) => this.attachLanSession(role, link, identity),
      openRemoteHost: () => {
        if (this.hostSessionClient) {
          this.lanGame?.close();
          this.remoteGame?.openHost(this.hostSessionClient.sessionId);
        } else {
          this.lanGame?.clearSession();
          this.lanGame?.close();
          this.remoteGame?.openHost(this.hostResumeSessionId ?? undefined);
        }
      },
      guestIdentity: (sessionId) => guestResumeIdentity(sessionId),
      linkState: (role, link, state) => this.handleLanLinkState(role, link, state),
      requestSave: () => this.guestSessionClient?.requestHostSave() ?? false,
      startMatch: () => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'start-match' });
        return true;
      },
      assignRealm: (peerId, realmId) => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'assign-realm', peerId, realmId });
        return true;
      },
      approveReclaim: (peerId, approve) => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'approve-reclaim', peerId, approve });
        return true;
      },
      selectRealm: (realmId) => this.guestSessionClient?.selectRealm(realmId) ?? false,
      setReady: (ready) => this.guestSessionClient?.setReady(ready) ?? false,
      detach: () => this.detachLanSession(),
    });
    this.remoteGame = new FirebaseRemoteGameSessionPanel(this.ui, (handlers) => new FirebaseRemoteGameSession({
      createHost: (onEvent, sessionId, iceServers) => LanDataChannel.createHost(onEvent, sessionId, iceServers),
      createGuest: (offer, onEvent, iceServers) => LanDataChannel.createGuest(offer, onEvent, iceServers),
    }, handlers), {
      attach: (role, link, identity) => this.attachLanSession(role, link, identity),
      guestIdentity: (sessionId) => guestResumeIdentity(sessionId),
      linkState: (role, link, state) => this.handleLanLinkState(role, link, state),
      requestSave: () => this.guestSessionClient?.requestHostSave() ?? false,
      startMatch: () => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'start-match' });
        return true;
      },
      assignRealm: (peerId, realmId) => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'assign-realm', peerId, realmId });
        return true;
      },
      approveReclaim: (peerId, approve) => {
        if (!this.worker || !this.hostSessionClient) return false;
        this.worker.postMessage({ type: 'sessionAdmin', action: 'approve-reclaim', peerId, approve });
        return true;
      },
      selectRealm: (realmId) => this.guestSessionClient?.selectRealm(realmId) ?? false,
      setReady: (ready) => this.guestSessionClient?.setReady(ready) ?? false,
      detach: () => this.detachLanSession(),
    });
    this.pause = new PauseMenu(this.ui, {
      resume: () => {
        if (!this.wasPaused) this.send({ type: 'setPaused', paused: false });
      },
      openSave: () => this.saveLoad.open('save'),
      openLoad: () => this.saveLoad.open('load'),
      openLanSession: () => {
        this.pause.hide();
        if (this.remoteGame?.isActive) this.remoteGame.openCurrent();
        else if (this.worker && this.state === 'playing' && !this.guestSessionClient) {
          if (this.lanGame?.isHost) this.lanGame.openCurrent();
          else this.lanGame?.openHost(this.hostSessionClient?.sessionId ?? this.hostResumeSessionId ?? undefined);
        } else this.lanGame?.openCurrent();
      },
      openSandbox: () => this.sandbox.toggle(true),
      openSettings: () => this.settingsPanel.open(),
      toMenu: () => this.exitToMenu(),
      sandboxEnabled: () => this.cw.sandbox.enabled,
    });
    this.menu = new MainMenu(this.ui, {
      newGame: (cfg) => this.newGame(cfg),
      hostGame: (cfg) => this.startHostGame(cfg),
      hostRemoteGame: (cfg) => this.startRemoteHostGame(cfg),
      openLoad: () => this.saveLoad.open('load'),
      openSettings: () => this.settingsPanel.open(),
      openLanTest: () => this.lanTest?.open(),
      openLanGame: () => this.lanGame?.openGuest(),
      openRemoteGame: () => this.remoteGame?.openGuest(),
      continueGame: () => void this.continueGame(),
      hasContinue: async () => (await this.saves.list()).length > 0,
    });
    this.hud = new HudOverlay(this.ui, this.api);
    this.info = new InfoBoxPanel(this.ui, this.api);
    this.counters = new MapCounters(this.ui, this.api);
    this.counters.hidden = true;
    this.mobileControls = new MobileControls(this.ui, {
      openNotifications: () => this.hud.openDrawer('log'),
      openDiplomacy: () => this.openModal('diplomacy'),
      openCity: () => this.showCapitalProvince(),
      openManagement: () => this.openModal('edicts'),
      openTrade: () => this.hud.openDrawer('couriers'),
      openAction: () => this.openMobileAction(),
      toggleOrderMode: () => this.toggleMobileOrderMode(),
      zoomIn: () => this.scene.controller.zoomBy(MOBILE_ZOOM_FACTOR),
      zoomOut: () => this.scene.controller.zoomBy(1 / MOBILE_ZOOM_FACTOR),
      showDetails: () => this.showMobileDetails(),
      showMap: () => this.showMobileMap(),
    });
    this.formation = new ArmyFormationModal(this.ui, this.api);
    this.council = new WarCouncilModal(this.ui, this.api);
    this.diplo = new DiplomacyGovernanceModal(this.ui, this.api);
    this.sandbox = new SandboxDrawer(this.ui, this.api);
    this.timelapse = new TimelapsePlayer(this.ui, this.api);
    this.ui.append(this.disambig);
    this.scene.onFrame = (dt) => this.onFrame(dt);
    this.scene.onTier = (tier) => this.hud.setTier(tier);
    // Rendering is the layer that can break at runtime on a machine that started fine (driver reset,
    // GPU process crash, context loss). Report it once, on screen, instead of freezing silently.
    this.scene.onFrameError = (e) => {
      if (!this.frameFailureShown) {
        this.frameFailureShown = true;
        const box = div('scene-error');
        box.append(span('', t('render.stalled')));
        this.ui.append(box);
        window.setTimeout(() => box.remove(), 9000);
      }
      console.error('[render]', e);
    };
    this.counters.onClickPick = (e) => this.handleClick(e);
    this.counters.onMobileOrderTarget = (e) => {
      if (!this.mobileOrderTargeting) return false;
      this.handleOrder(e);
      this.setMobileOrderTargeting(false);
      return true;
    };
    this.bindInput();
    this.applySettings(this.settings);
    document.title = t('app.title');
    setTimeout(() => this.loadMenuWorld(), 60);
    this.autosave = window.setInterval(() => {
      if (this.state === 'playing' && !this.guestView && !this.hostSessionClient && !this.cw.paused && !this.cw.victory) {
        void this.saveNamed('Autosave', 'autosave-slot', true);
      }
    }, 150000);
    const remoteInvite = consumeRemoteInviteFromLocation();
    if (remoteInvite) this.remoteGame?.openGuest(remoteInvite);
    this.hostAutosaveTimer = window.setInterval(() => {
      if (this.state === 'playing' && !this.guestView && this.hostSessionClient && !this.cw.victory) {
        void this.persistHostAutosave();
      }
    }, MULTIPLAYER_AUTOSAVE_INTERVAL_MS);
  }

  /* ------------------------------------------------------------ lifecycle */
  private loadMenuWorld(): void {
    const geo = generateWorld({ seed: hashString('sovereign-menu-2'), provinceCount: 170, cityCount: 12, villagesPerCity: 2, realmCount: 5, light: true });
    this.menuGeo = geo;
    if (this.state === 'menu') {
      this.geo = geo;
      this.scene.loadGeometry(geo, true);
    }
  }

  /** Idempotent: safe to call after a failed boot and twice (React StrictMode mounts twice). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearInterval(this.autosave);
    window.clearInterval(this.hostAutosaveTimer);
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.lanTest?.dispose();
    this.lanTest = null;
    this.lanGame?.dispose();
    this.lanGame = null;
    this.remoteGame?.dispose();
    this.remoteGame = null;
    this.mobileControls?.dispose();
    this.detachLanSession();
    this.worker?.terminate();
    this.worker = null;
    if (this.scene) this.scene.dispose();
    this.sound.dispose();
    this.host.remove();
  }

  private applyUiScale(): void {
    this.host.style.setProperty('--ui-scale', String(this.settings.uiScale));
  }

  private applySettings(s: SettingsConfig): void {
    this.settings = s;
    this.saves.saveSettings(s);
    setLanguage(s.language);
    // i18n itself is DOM-free (shared layer); the document language is applied here.
    document.documentElement.lang = s.language;
    document.title = t('app.title');
    this.applyUiScale();
    this.scene.applySettings(s);
    const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.scene.controller.edgePan = s.edgePan && !coarsePointer;
    this.sound.setVolumes({ master: s.master, ambient: s.ambient, sfx: s.sfx, mute: s.mute });
  }

  private sfx(n: SfxName): void {
    this.sound.play(n);
  }

  private send(c: Command): void {
    if (this.guestView) {
      const guestCommand = guestGameplayCommand(c);
      if (guestCommand) this.guestSessionClient?.sendCommand(guestCommand);
      return;
    }
    this.worker?.postMessage(c);
  }

  /**
   * The one place that pushes state to the UI (Phase 2.5).
   *
   * `listeners` is the legacy coarse channel (`api.subscribe`) kept for panels that genuinely redraw
   * on any change; `uiState` is the selective channel that the HUD and the panels migrate to. Both are
   * fed from here so there is exactly one definition of "the world changed".
   */
  private notify(): void {
    this.syncUiState();
    this.listeners.forEach((f) => f());
  }

  /** Mirror the few presentation values the UI needs; the store no-ops when nothing changed. */
  private syncUiState(): void {
    const prev = this.uiState.get();
    const selection = this.sel;
    const sameSel =
      prev.selection.kind === selection.kind &&
      prev.selection.id === selection.id &&
      prev.selection.province === selection.province &&
      prev.selection.armies.length === selection.armies.length &&
      prev.selection.armies.every((id, i) => id === selection.armies[i]);
    this.uiState.set({
      phase: this.state,
      realm: this.cw.playerRealm,
      // reuse the previous object when the selection did not change, so its subscribers stay quiet
      selection: sameSel ? prev.selection : { kind: selection.kind, armies: [...selection.armies], province: selection.province, id: selection.id },
      paused: this.cw.paused,
      speed: this.cw.speed,
      day: this.cw.day,
      revision: prev.revision + 1,
    });
  }

  /* ------------------------------------------------------------ worker */
  private startWorker(): Worker {
    this.worker?.terminate();
    const w = new SimWorkerCtor();
    w.onmessage = (e: MessageEvent<WorkerMessage>) => this.onWorker(e.data);
    w.onerror = (e) => this.hud.toast(`Worker: ${e.message}`, 'bad');
    this.worker = w;
    return w;
  }

  private onWorker(m: WorkerMessage): void {
    switch (m.type) {
      case 'progress':
        this.menu.setLoading(m.stage, m.pct);
        break;
      case 'geometry':
        this.geometryBaseline = {
          provinces: structuredClone(m.packet.provinces),
          roads: m.packet.roads.slice(),
          bridges: m.packet.bridges.slice(),
        };
        this.geo = fromPacket(m.packet);
        this.cw.reset();
        this.scene.loadGeometry(this.geo, false);
        this.menu.setLoading('upload', 0.95);
        break;
      case 'delta': {
        const events = this.cw.apply(m.packet);
        this.scene.syncDynamicGeometry(m.packet.dynamicRoads, m.packet.dynamicBridges, m.packet.settlementChanges);
        this.scene.syncWorld(this.cw);
        if (m.packet.full) {
          this.beginPlay();
          if (this.pendingHostTransport) {
            const transport = this.pendingHostTransport;
            this.pendingHostTransport = null;
            if (transport === 'remote') this.remoteGame?.openHost(this.hostResumeSessionId ?? undefined);
            else this.lanGame?.openHost(this.hostResumeSessionId ?? undefined);
          }
        } else this.hud.pushEvents(events);
        this.pruneSelection();
        this.notify();
        this.showMatchOutcomeIfNeeded();
        break;
      }
      case 'session-frame':
      case 'session-status':
        // HostGameSessionClient subscribes directly to these messages when a LAN session is started.
        break;
      case 'saved': {
        const r = this.pending.get(m.reqId);
        this.pending.delete(m.reqId);
        r?.(m.save);
        break;
      }
      case 'council':
        this.council.show(m.session);
        break;
      case 'error':
        if (m.message === 'version' || m.message === 'checksum') this.hud.toast(t(m.message === 'version' ? 'save.badVersion' : 'save.checksum'), 'warn');
        else console.error(m.message);
        break;
    }
  }

  private showMatchOutcomeIfNeeded(): void {
    if (!this.cw.victory || this.victoryShown || this.state !== 'playing') return;
    this.victoryShown = true;
    const guestView = this.guestView;
    window.setTimeout(() => {
      if (this.disposed || this.state !== 'playing') return;
      this.timelapse.play(() => {
        if (guestView) {
          this.lanGame?.clearSession();
          this.detachLanSession();
        } else this.exitToMenu();
      });
    }, 1400);
  }

  /** Geometry makes the first guest a spectator; commands remain disabled until host authorization exists. */
  private beginGuestView(): void {
    if (!this.cw.ready || !this.geo || !this.guestSessionClient) return;
    this.guestView = true;
    this.state = 'playing';
    this.victoryShown = false;
    this.menu.hide();
    this.menu.setLoading(null);
    this.hud.show();
    this.mobileControls.show();
    this.mobileControls.setNotificationCount(this.hud.unreadNotificationCount());
    this.info.show();
    this.counters.hidden = false;
    this.pause.hide();
    this.scene.menuMode = false;
    this.scene.setMapMode('terrain');
    this.clearSelection();
    const me = this.cw.player;
    const capital = me ? this.geo.provinces[me.capital] : null;
    if (capital) {
      this.scene.controller.moveTo(capital.x, capital.z, 300);
      this.scene.controller.snap();
    }
    this.notify();
  }

  private beginPlay(): void {
    this.state = 'playing';
    this.victoryShown = false;
    this.menu.hide();
    this.menu.setLoading(null);
    this.hud.show();
    this.mobileControls.show();
    this.mobileControls.setNotificationCount(this.hud.unreadNotificationCount());
    this.info.show();
    this.counters.hidden = false;
    this.scene.menuMode = false;
    const me = this.cw.player;
    const geo = this.geo!;
    if (this.extras) {
      this.scene.fog.deserialize(this.extras.explored);
      this.scene.controller.moveTo(this.extras.camX, this.extras.camZ, this.extras.camDist);
      this.scene.controller.goal.yaw = this.extras.camYaw;
      this.extras = null;
    } else if (me) {
      const cap = geo.provinces[me.capital]!;
      this.scene.controller.moveTo(cap.x, cap.z, 300);
    }
    this.scene.controller.snap();
    this.clearSelection();
    this.sandbox.sync();
    this.sandbox.render();
    this.hud.setMode('terrain');
    this.scene.setMapMode('terrain');
    this.hud.toast(t('hud.pressSpace'), 'info');
  }

  private newGame(cfg: NewGameConfig): void {
    this.startNewGame(cfg, null);
  }

  private startHostGame(cfg: NewGameConfig): void {
    this.startNewGame(cfg, 'lan');
  }

  private startRemoteHostGame(cfg: NewGameConfig): void {
    this.startNewGame(cfg, 'remote');
  }

  private startNewGame(cfg: NewGameConfig, hostTransport: 'lan' | 'remote' | null): void {
    this.guestView = false;
    this.setMobileOrderTargeting(false);
    this.mobileControls.hide();
    this.hostResumeSessionId = null;
    this.remoteGame?.clearSession();
    this.lanGame?.clearSession();
    this.detachLanSession();
    this.lanGame?.close();
    this.pendingHostTransport = hostTransport;
    this.sound.init();
    this.state = 'loading';
    this.extras = null;
    this.menu.setLoading('start', 0);
    this.startWorker().postMessage({ type: 'init', config: cfg } satisfies Command);
  }

  private loadSave(save: SaveGame): void {
    this.guestView = false;
    this.hostResumeSessionId = save.world.multiplayer?.sessionId ?? null;
    this.remoteGame?.clearSession();
    this.lanGame?.clearSession();
    this.detachLanSession();
    this.lanGame?.close();
    this.pendingHostTransport = null;
    this.sound.init();
    this.state = 'loading';
    this.extras = save.client;
    this.pause.hide();
    this.closeModals();
    this.menu.show();
    this.menu.setLoading('start', 0);
    this.startWorker().postMessage({ type: 'load', save } satisfies Command);
  }

  private async continueGame(): Promise<void> {
    const list = await this.saves.list();
    const latest = list[0];
    if (!latest) return;
    const data = await this.saves.load(latest.id);
    if (data) this.loadSave(data);
  }

  private exitToMenu(): void {
    this.guestView = false;
    this.setMobileOrderTargeting(false);
    this.mobileControls.hide();
    this.pendingHostTransport = null;
    this.hostResumeSessionId = null;
    this.remoteGame?.clearSession();
    this.lanGame?.clearSession();
    this.detachLanSession();
    this.lanGame?.close();
    this.worker?.terminate();
    this.worker = null;
    this.cw.reset();
    this.state = 'menu';
    this.clearSelection();
    this.scene.closeInterior();
    this.closeModals();
    this.hud.hide();
    this.info.hide();
    this.counters.hidden = true;
    this.pause.hide();
    this.scene.menuMode = true;
    if (this.menuGeo) {
      this.geo = this.menuGeo;
      this.scene.loadGeometry(this.menuGeo, true);
    }
    this.menu.show();
  }

  /* --------------------------------------------------------- LAN session */
  private attachLanSession(role: LanGameRole, link: LanGameSessionLink, identity: GuestResumeCredential | null): void {
    if (role === 'guest') this.detachLanSession();
    if (role === 'guest' && identity) this.remoteGame?.setGuestIdentity(identity);
    const sessionId = link.currentSessionId;
    if (role === 'host') {
      this.hostResumeSessionId = sessionId;
      if (!this.worker || !this.cw.ready || !this.geo || this.state !== 'playing') {
        this.setMultiplayerStatus('lanGame.status.hostUnavailable', 'error');
        link.close();
        return;
      }
      if (this.hostSessionClient) {
        if (this.hostSessionClient.sessionId !== sessionId || !this.hostSessionClient.addPeerPort(link)) {
          this.setMultiplayerStatus('lanGame.status.bridgeError', 'error');
          link.close();
        }
        return;
      }
      // Static geometry must not carry the host's live ownership map; each peer receives only its
      // own last-known province state in the ACK-gated projected snapshot.
      const guestGeometry = projectGeometryForGuest(
        toPacket(this.geo),
        new Array<number>(this.cw.provinces.length).fill(-1),
        this.cw.throneProvince,
        this.geometryBaseline ?? undefined,
      );
      this.hostSessionClient = new HostGameSessionClient(this.worker, link, sessionId, guestGeometry, (event) => this.handleHostSessionEvent(event));
      this.hostSessionClient.startQualityPolling(SESSION_QUALITY_POLL_INTERVAL_MS);
      this.adaptivePacing.setEnabled(true);
      this.startPacingTimer();
      return;
    }
    if (this.worker || this.state !== 'menu') {
      this.setMultiplayerStatus('lanGame.status.guestUnavailable', 'error');
      link.close();
      return;
    }
    if (!identity) {
      this.setMultiplayerStatus('lanGame.status.guestIdentityError', 'error');
      return;
    }
    this.guestSessionClient = new GuestGameSessionClient(link, this.cw, { sessionId, ...identity }, (event) => this.handleGuestSessionEvent(event));
  }

  private setMultiplayerStatus(key: import('../shared/i18n').PlainKey, kind: 'info' | 'good' | 'error' = 'info'): void {
    this.lanGame?.setStatus(key, kind);
    this.remoteGame?.setStatus(key, kind);
  }

  private setMultiplayerStatusText(text: string, kind: 'info' | 'good' | 'error' = 'info'): void {
    this.lanGame?.setStatusText(text, kind);
    this.remoteGame?.setStatusText(text, kind);
  }

  private setMultiplayerLobby(state: SessionLobbyState): void {
    this.lanGame?.setLobbyState(state, this.hostSessionClient?.qualitySnapshot());
    this.remoteGame?.setLobbyState(state, this.hostSessionClient?.qualitySnapshot());
  }

  /**
   * Host-only pacing. The controller may only move within the existing
   * `clamp(1..5)` range; the resulting change is posted as a normal `setSpeed`
   * command, so guests receive it through the Worker exactly as a manual change.
   */
  private applyAdaptivePacing(): void {
    const host = this.hostSessionClient;
    if (!host || this.guestSessionClient || this.state !== 'playing' || this.cw.victory) return;
    const current = this.lastAppliedSpeed ?? this.cw.speed;
    const decision = this.adaptivePacing.evaluate(current, host.qualitySummary(), Date.now());
    if (!decision?.changed || decision.speed === current) return;
    this.lastAppliedSpeed = decision.speed;
    this.send({ type: 'setSpeed', speed: decision.speed });
  }

  private startPacingTimer(): void {
    this.stopPacingTimer();
    this.pacingTimer = window.setInterval(() => this.applyAdaptivePacing(), ADAPTIVE_PACING_EVALUATION_INTERVAL_MS);
  }

  private stopPacingTimer(): void {
    if (this.pacingTimer !== null) {
      window.clearInterval(this.pacingTimer);
      this.pacingTimer = null;
    }
  }

  private handleLanLinkState(role: LanGameRole, link: LanGameSessionLink, state: LanLinkState): void {
    if (state === 'connected') {
      this.setMultiplayerStatus('lanGame.status.connected', 'good');
      if (role === 'guest') this.guestSessionClient?.start();
      return;
    }
    if (state === 'failed' || state === 'closed') {
      if (role === 'host') this.hostSessionClient?.removePeerPort(link);
      else this.detachLanSession();
    }
  }

  private handleHostSessionEvent(event: HostGameSessionEvent): void {
    if (event.type === 'bridge-error') {
      this.setMultiplayerStatus('lanGame.status.bridgeError', 'error');
      return;
    }
    if (event.type === 'save-request') {
      void this.fulfillGuestSaveRequest(event.peerId, event.requestId);
      return;
    }
    // Quality samples feed the pacing controller; they carry no game state.
    if (event.type === 'quality') return;
    const status = event.status;
    if (status.state === 'ready') this.setMultiplayerStatus('lanGame.status.hostReady', 'good');
    else if (status.state === 'lobby') this.setMultiplayerLobby(status.lobby);
    else if (status.state === 'snapshot-sent') this.setMultiplayerStatus('lanGame.status.snapshotSent', 'info');
    else if (status.state === 'guest-ready') this.setMultiplayerStatus('lanGame.status.guestReady', 'good');
    else if (status.state === 'stopped') this.setMultiplayerStatus('lanGame.status.disconnected');
    else if (status.state === 'rejected') this.setMultiplayerStatusText(t('lanGame.status.workerRejected', { reason: status.reason }), 'error');
  }

  private async fulfillGuestSaveRequest(peerId: string, requestId: number): Promise<void> {
    const saved = await this.persistHostAutosave();
    this.hostSessionClient?.completeGuestSaveRequest(peerId, requestId, saved);
  }

  private handleGuestSessionEvent(event: GuestGameSessionEvent): void {
    if (event.type === 'join-rejected') {
      const key = event.reason === 'session-full' ? 'lanGame.status.sessionFull'
        : event.reason === 'roster-locked' ? 'lanGame.status.rosterLocked'
          : event.reason === 'authentication-failed' ? 'lanGame.status.authenticationFailed' : 'lanGame.status.realmUnavailable';
      this.setMultiplayerStatus(key, 'error');
    } else if (event.type === 'lobby') {
      this.setMultiplayerLobby(event.state);
      const ownSeat = event.state.seats.find((seat) => seat.peerId === this.guestSessionClient?.peerId);
      if (ownSeat?.reclaimPending) this.setMultiplayerStatus('lanGame.status.reclaimPending', 'info');
    } else if (event.type === 'welcome') {
      this.setMultiplayerStatusText(t('lanGame.status.welcome', { realm: event.identity.realmId + 1 }), 'good');
    } else if (event.type === 'snapshot-progress') {
      this.setMultiplayerStatusText(t('lanGame.status.snapshotProgress', { received: event.receivedChunks, total: event.totalChunks }));
    } else if (event.type === 'ready') {
      this.setMultiplayerStatusText(t('lanGame.status.snapshotReady', { realm: this.cw.playerRealm + 1, tick: event.tick }), 'good');
      this.notify();
    } else if (event.type === 'geometry-ready') {
      this.geo = fromPacket(event.packet);
      this.scene.loadGeometry(this.geo, false);
      this.scene.syncDynamicGeometry(this.cw.dynamicRoads, this.cw.dynamicBridges, this.cw.settlementChanges);
      this.scene.syncWorld(this.cw);
      this.beginGuestView();
      this.showMatchOutcomeIfNeeded();
      this.setMultiplayerStatus('lanGame.status.geometryReady', 'good');
    } else if (event.type === 'delta-applied') {
      this.scene.syncDynamicGeometry(event.packet.dynamicRoads, event.packet.dynamicBridges, event.packet.settlementChanges);
      this.scene.syncWorld(this.cw);
      this.hud.pushEvents(event.packet.events);
      this.pruneSelection();
      this.notify();
      this.showMatchOutcomeIfNeeded();
    } else if (event.type === 'command-ack') {
      this.setMultiplayerStatus('lanGame.status.commandAccepted', 'good');
    } else if (event.type === 'command-rejected') {
      this.setMultiplayerStatus('lanGame.status.commandRejected', 'error');
    } else if (event.type === 'council') {
      this.council.show(event.session);
    } else if (event.type === 'save-result') {
      this.setMultiplayerStatus(event.saved ? 'lanGame.status.saveCompleted' : 'lanGame.status.saveFailed', event.saved ? 'good' : 'error');
    } else if (event.type === 'error') {
      this.setMultiplayerStatusText(t('lanGame.status.guestError', { reason: event.error }), 'error');
    }
  }

  /** Adapters are disposed before their Worker or DataChannel owners are torn down. */
  private detachLanSession(): void {
    const host = this.hostSessionClient;
    const guest = this.guestSessionClient;
    this.hostSessionClient = null;
    this.guestSessionClient = null;
    this.adaptivePacing.setEnabled(false);
    this.lastAppliedSpeed = null;
    this.stopPacingTimer();
    host?.dispose();
    if (guest) {
      guest.dispose();
      this.cw.reset();
      if (!this.worker && this.state === 'playing') this.restoreMenuAfterGuestDisconnect();
      else this.notify();
    }
  }

  private restoreMenuAfterGuestDisconnect(): void {
    this.guestView = false;
    this.state = 'menu';
    this.clearSelection();
    this.scene.menuMode = true;
    this.hud.hide();
    this.info.hide();
    this.counters.hidden = true;
    this.pause.hide();
    this.menu.setLoading(null);
    if (this.menuGeo) {
      this.geo = this.menuGeo;
      this.scene.loadGeometry(this.menuGeo, true);
    }
    this.menu.show();
    this.notify();
  }

  /* ------------------------------------------------------------ saving */
  private requestSave(name: string): Promise<SaveGame> {
    return new Promise((resolve) => {
      const id = this.reqId++;
      this.pending.set(id, (s) => {
        const f = this.scene.controller;
        s.client = { explored: this.scene.fog.serialize(), camX: f.goal.x, camZ: f.goal.z, camDist: f.goal.dist, camYaw: f.goal.yaw };
        resolve(s);
      });
      this.send({ type: 'save', name, reqId: id });
    });
  }

  private async saveNamed(name: string, slotId?: string, silent = false): Promise<void> {
    const save = await this.requestSave(name);
    await this.saves.save(name, save, slotId);
    if (!silent) this.hud.toast(t('save.saved'), 'good');
  }

  private persistHostAutosave(): Promise<boolean> {
    if (this.hostAutosavePromise) return this.hostAutosavePromise;
    if (!this.worker || this.state !== 'playing' || this.guestView || !this.hostSessionClient) return Promise.resolve(false);
    const operation = (async (): Promise<boolean> => {
      try {
        const save = await this.requestSave('Autosave');
        await this.saves.save('Autosave', save, 'autosave-slot');
        return true;
      } catch {
        return false;
      }
    })();
    this.hostAutosavePromise = operation;
    void operation.then(() => {
      if (this.hostAutosavePromise === operation) this.hostAutosavePromise = null;
    });
    return operation;
  }

  /* ------------------------------------------------------------ selection */
  /** Apply a rule result (see app/input/selection.ts) to the mirror, the scene and the UI. */
  private applySelection(next: Selection): void {
    if (next === this.sel) return;
    this.sel.kind = next.kind;
    this.sel.armies = [...next.armies];
    this.sel.province = next.province;
    this.sel.id = next.id;
    this.scene.selectedArmies = new Set(next.armies);
    this.scene.selectedProvince = next.province;
    // Publish an immutable snapshot: `api.ui.select(s => s.selection)` compares by identity, so
    // mutating the array in place would hide the change from every panel.
    this.notify();
    this.info.refresh();
  }

  /** What the selection rules may read: existence + ownership, nothing else. */
  private selectionWorld(): SelectionWorld {
    return { playerRealm: this.cw.playerRealm, armies: this.cw.armies, battles: this.cw.battles, sieges: this.cw.sieges, couriers: this.cw.couriers };
  }

  private selectArmies(ids: number[], additive = false): void {
    const next = resolveArmySelection(this.selectionWorld(), this.sel, ids, additive);
    this.applySelection(next);
    if (next.kind !== 'none') this.sfx('click');
  }
  private selectProvince(id: number): void {
    this.applySelection(resolveProvinceSelection(id));
    this.sfx('click');
  }
  private selectEntity(kind: 'siege' | 'battle' | 'courier', id: number): void {
    this.applySelection(resolveEntitySelection(kind, id));
    if (kind === 'courier') {
      const courier = this.cw.couriers.get(id);
      if (courier) {
        const live = courierFocusPoint(courier, this.scene.courierRenderPos(id));
        this.scene.controller.moveTo(live.x, live.z, 170);
      }
    }
    this.sfx('click');
  }
  private clearSelection(): void {
    this.applySelection(NO_SELECTION);
  }

  private setMobileOrderTargeting(active: boolean): void {
    this.mobileOrderTargeting = active;
    this.mobileControls?.setOrderMode(active);
    this.host.classList.toggle('mobile-order-mode', active);
  }

  private toggleMobileOrderMode(): void {
    if (this.mobileOrderTargeting) {
      this.setMobileOrderTargeting(false);
      return;
    }
    if (ownArmyIds(this.selectionWorld(), this.sel).length === 0) {
      this.hud.toast(t('hud.selectArmyFirst'), 'warn');
      return;
    }
    this.setMobileOrderTargeting(true);
    this.hud.toast(t('mobile.moveHint'), 'info');
  }

  private focusCapital(): void {
    const capital = this.cw.player ? this.geo?.provinces[this.cw.player.capital] : undefined;
    if (capital) this.scene.controller.moveTo(capital.x, capital.z, 300);
  }

  private showCapitalProvince(): void {
    const capital = this.cw.player ? this.geo?.provinces[this.cw.player.capital] : undefined;
    if (!capital) return;
    this.selectProvince(capital.id);
    this.focusCapital();
  }

  private showMobileDetails(): void {
    if (this.sel.kind === 'province') {
      const province = this.geo?.provinces[this.sel.province];
      if (province) {
        this.scene.controller.moveTo(province.x, province.z, 145);
        this.info.show();
        return;
      }
    }
    if (this.sel.kind === 'armies') {
      const army = this.cw.armies.get(this.sel.armies[0] ?? -1);
      if (army) {
        this.scene.controller.moveTo(army.x, army.z, 145);
        this.info.show();
        return;
      }
    }
    if (this.sel.kind === 'siege') {
      const siege = this.cw.sieges.get(this.sel.id);
      const province = siege ? this.geo?.provinces[siege.province] : undefined;
      if (province) {
        this.scene.controller.moveTo(province.x, province.z, 145);
        this.info.show();
        return;
      }
    }
    if (this.sel.kind === 'battle') {
      const battle = this.cw.battles.get(this.sel.id);
      if (battle) {
        this.scene.controller.moveTo(battle.x, battle.z, 145);
        this.info.show();
        return;
      }
    }
    if (this.sel.kind === 'courier') {
      const courier = this.cw.couriers.get(this.sel.id);
      if (courier) {
        const point = courierFocusPoint(courier, this.scene.courierRenderPos(this.sel.id));
        this.scene.controller.moveTo(point.x, point.z, 145);
        this.info.show();
        return;
      }
    }
    this.showCapitalProvince();
  }

  private showMobileMap(): void {
    this.hud.showMinimap();
    const capital = this.cw.player ? this.geo?.provinces[this.cw.player.capital] : undefined;
    const target = capital ?? { x: WORLD_SIZE / 2, z: WORLD_SIZE / 2 };
    this.scene.controller.moveTo(target.x, target.z, 900);
  }

  private openMobileAction(): void {
    const own = ownArmyIds(this.selectionWorld(), this.sel);
    if (own.length) this.openModal('formation', own[0]);
    else this.toggleMobileOrderMode();
  }

  private pruneSelection(): void {
    this.applySelection(pruneSelection(this.selectionWorld(), this.sel));
  }

  /* ------------------------------------------------------------ modals */
  private openModal(m: ModalName, arg?: number): void {
    this.setMobileOrderTargeting(false);
    switch (m) {
      case 'formation': this.formation.open(arg ?? this.sel.armies[0] ?? -1); break;
      case 'diplomacy': this.diplo.open('diplomacy'); break;
      case 'court': this.diplo.open('court'); break;
      case 'edicts': this.diplo.open('edicts'); break;
      case 'sandbox': this.sandbox.toggle(true); break;
      case 'ledger': this.hud.openDrawer('ledger'); break;
      case 'couriers': this.hud.openDrawer('couriers'); break;
      case 'council': break;
    }
  }

  private closeModals(): void {
    this.formation.close();
    this.council.close();
    this.diplo.close();
  }

  private anyModalOpen(): boolean {
    return this.diplo.isOpen || !this.formation.root.classList.contains('hidden') || !this.council.root.classList.contains('hidden');
  }

  private openPause(): void {
    if (this.guestView) return;
    this.setMobileOrderTargeting(false);
    this.wasPaused = this.cw.paused;
    if (!this.cw.paused) this.send({ type: 'setPaused', paused: true });
    this.pause.show();
  }

  /* ------------------------------------------------------------ input */
  private bindInput(): void {
    const canvas = this.scene.renderer.domElement;
    const on = <T extends Event>(el: EventTarget, type: string, fn: (e: T) => void): void => {
      el.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener));
    };
    on<PointerEvent>(window, 'pointerdown', () => this.sound.init());
    on<MouseEvent>(this.host, 'click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (btn) {
        this.sfx('click');
        btn.blur();
      }
      if (!(e.target as HTMLElement).closest('.disambig')) this.disambig.classList.add('hidden');
    });
    on<MouseEvent>(this.host, 'contextmenu', (e) => {
      e.preventDefault();
      if (this.state === 'playing' && !(e.target as HTMLElement).closest('.panel, .modal, .disambig')) this.handleOrder(e);
    });
    on<PointerEvent>(canvas, 'pointermove', (e) => {
      if (this.state !== 'playing' || e.pointerType === 'touch') return;
      const now = performance.now();
      if (now - this.lastHover < 90) return;
      this.lastHover = now;
      const p = this.scene.pickTerrain(e.clientX, e.clientY);
      this.scene.hoverProvince = p ? this.scene.provinceAtPoint(p.x, p.z) : -1;
      this.scene.controller.blocked = false;
    });
    on<KeyboardEvent>(window, 'keydown', (e) => this.onKey(e));
    const blockEdge = (e: Event): void => {
      this.scene.controller.blocked = !!(e.target as HTMLElement).closest?.('.panel, .modal, .counter, .stack, .badge, .plate, .pin');
    };
    on<PointerEvent>(this.ui, 'pointermove', blockEdge);
  }

  private onKey(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (this.state !== 'playing') return;
    if (this.timelapse.isOpen) return;
    const resolved = this.resolveAndRunKey(e);
    const a = resolved?.action;
    if (!a) return;
    if (resolved?.preventDefault) e.preventDefault();
    switch (a.kind) {
      case 'closeDisambig': this.disambig.classList.add('hidden'); break;
      case 'closeSettings': this.settingsPanel.close(); break;
      case 'speed': this.lastAppliedSpeed = a.speed; this.send({ type: 'setSpeed', speed: a.speed }); break;
      case 'corps': {
        this.send({ type: 'corps', key: a.key, ids: this.sel.armies });
        this.hud.toast(t('hud.groupAssigned', { n: a.key }), 'info');
        break;
      }
      case 'selectCorps': this.selectArmies(a.armyIds); break;
      case 'cycleArmy': this.selectArmies([a.armyId]); this.scene.controller.moveTo(a.x, a.z); break;
      case 'focusCapital': this.scene.controller.moveTo(a.x, a.z, 260); break;
      case 'mapMode':
        this.scene.setMapMode(a.mode);
        this.hud.setMode(a.mode);
        this.uiState.set({ mapMode: a.mode });
        break;
      // the HUD only has log/ledger/couriers drawers; the rest open modals
      case 'drawer':
        if (!this.guestView) {
          if (a.drawer === 'log' || a.drawer === 'ledger' || a.drawer === 'couriers') this.hud.openDrawer(a.drawer);
          else this.api.openModal(a.drawer === 'court' ? 'court' : a.drawer === 'edicts' ? 'edicts' : 'diplomacy');
        }
        break;
      case 'pauseToggle': this.send({ type: 'setPaused', paused: !this.cw.paused }); break;
      case 'togglePauseMenu': if (!this.guestView) { if (a.open) this.openPause(); else this.pause.toggle(); } break;
      case 'closeModals': this.closeModals(); break;
      case 'selectAllArmies': this.selectArmies(a.ids); break;
      default: break;
    }
  }

  /** Thin adapter: resolve a key onto an intent, then execute it here (app layer owns side effects). */
  private resolveAndRunKey(e: KeyboardEvent): HotkeyResult | null {
    return resolveHotkey(e, {
      sel: { kind: this.sel.kind === 'none' ? null : this.sel.kind === 'armies' ? 'armies' : this.sel.kind === 'province' ? 'province' : 'entity', armies: this.sel.armies },
      paused: this.cw.paused,
      playerRealm: this.cw.playerRealm,
      armies: [...this.cw.armies.values()].map((a) => ({ id: a.id, owner: a.owner, x: a.x, z: a.z })),
      corps: [...this.cw.corps.values()].map((c) => ({ owner: c.owner, key: c.key, armyIds: c.armyIds })),
      mapMode: this.scene.getMapMode(),
      capital: this.cw.player ? this.geo?.provinces[this.cw.player.capital] : undefined,
      settingsOpen: this.settingsPanel.isOpen,
      disambigOpen: !this.disambig.classList.contains('hidden'),
      modalOpen: this.anyModalOpen(),
      pauseOpen: this.pause.isOpen,
    });
  }

  private handleClick(e: PointerEvent): void {
    if (this.state !== 'playing') return;
    this.disambig.classList.add('hidden');
    if (this.mobileOrderTargeting) {
      this.handleOrder(e);
      this.setMobileOrderTargeting(false);
      return;
    }
    const hits = this.scene.pick(e.clientX, e.clientY);
    const now = performance.now();
    const same = Math.hypot(e.clientX - this.lastClick.x, e.clientY - this.lastClick.y) < 6 && now - this.lastClick.t < 1400;
    this.lastClick = { x: e.clientX, y: e.clientY, t: now, i: same ? this.lastClick.i + 1 : 0 };
    if (hits.length === 0) {
      const p = this.scene.pickTerrain(e.clientX, e.clientY);
      const id = p ? this.scene.provinceAtPoint(p.x, p.z) : -1;
      if (id >= 0) this.selectProvince(id);
      else if (!e.shiftKey) this.clearSelection();
      return;
    }
    const hit = hits[same ? this.lastClick.i % hits.length : 0]!;
    this.applyHit(hit, e.shiftKey);
    if (hits.length > 1) this.showDisambig(hits, e.clientX, e.clientY);
  }

  private hitLabel(h: PickHit): string {
    const cw = this.cw;
    switch (h.type) {
      case 'army': {
        const a = cw.armies.get(h.id);
        return a ? `⚔ ${armyName(a)}` : '?';
      }
      case 'courier': return `🐎 ${t('info.courier')} #${h.id}`;
      case 'battle': return `💥 ${t('info.battleAt', { name: this.geo?.provinces[h.province]?.name ?? '' })}`;
      case 'siege': return `🏰 ${t('info.siegeOf', { name: this.geo?.provinces[h.province]?.name ?? '' })}`;
      case 'settlement': return `🏛 ${this.geo?.provinces[h.id]?.name ?? ''}`;
      default: return `🏠 ${h.building ? tt(`city.${h.building}`) : ''}`;
    }
  }

  private applyHit(h: PickHit, additive: boolean): void {
    switch (h.type) {
      case 'army': this.selectArmies([h.id], additive); break;
      case 'courier': this.selectEntity('courier', h.id); break;
      case 'battle': this.selectEntity('battle', h.id); break;
      case 'siege': this.selectEntity('siege', h.id); break;
      case 'settlement': this.selectProvince(h.id); break;
      case 'building': if (h.building) this.info.openBuilding(h.building); break;
    }
  }

  private showDisambig(hits: PickHit[], x: number, y: number): void {
    const d = this.disambig;
    d.replaceChildren(span('dis-title', t('hud.disambiguate')));
    const r = this.host.getBoundingClientRect();
    for (const h of hits.slice(0, 7)) d.append(button(this.hitLabel(h), () => {
      this.applyHit(h, false);
      d.classList.add('hidden');
    }, 'btn small'));
    d.style.left = `${Math.min(x - r.left + 12, r.width - 230)}px`;
    d.style.top = `${Math.min(y - r.top + 12, r.height - 260)}px`;
    d.classList.remove('hidden');
  }

  /** Right-click: order selected armies to ANY walkable coordinate (shift = queue waypoint). */
  private handleOrder(e: MouseEvent): void {
    const cw = this.cw;
    const ids = ownArmyIds(this.selectionWorld(), this.sel);
    if (!ids.length) return;
    const hits = this.scene.pick(e.clientX, e.clientY);
    const wars = cw.diplomacy?.wars ?? [];
    const hostile = (owner: number): boolean => owner < 0 || wars.some((w) => (w.attackers.includes(cw.playerRealm) && w.defenders.includes(owner)) || (w.defenders.includes(cw.playerRealm) && w.attackers.includes(owner)));
    const army = hits.find((h) => h.type === 'army' && !ids.includes(h.id));
    if (army) {
      const a = cw.armies.get(army.id);
      if (a) {
        this.send({ type: 'move', ids, x: a.x, z: a.z, append: e.shiftKey, mode: this.routeMode });
        this.sfx('hooves');
        return;
      }
    }
    const set = hits.find((h) => h.type === 'settlement');
    if (set && this.geo) {
      const g = this.geo.provinces[set.id]!;
      const p = cw.provinces[set.id];
      this.send({ type: 'move', ids, x: g.x, z: g.z, append: e.shiftKey, mode: this.routeMode });
      const currentlyVisible = !cw.visibility || cw.visibility.visible.includes(set.id);
      if (p && currentlyVisible && p.owner !== cw.playerRealm && hostile(p.owner)) {
        this.send({ type: 'order', ids, kind: 'besiege', province: set.id, entity: -1 });
      }
      this.sfx('hooves');
      return;
    }
    const p = this.scene.pickTerrain(e.clientX, e.clientY);
    if (p) {
      this.send({ type: 'move', ids, x: Math.min(WORLD_SIZE, Math.max(0, p.x)), z: Math.min(WORLD_SIZE, Math.max(0, p.z)), append: e.shiftKey, mode: this.routeMode });
      this.sfx('hooves');
    }
  }

  /* ------------------------------------------------------------ frame */
  private onFrame(dt: number): void {
    if (this.state !== 'playing') return;
    this.counters.update();
    this.info.updatePins();
    this.info.refresh();
    this.hud.drawMinimap();
    this.sound.update(dt);
    this.sound.setWeather(this.scene.weather.rainAtFocus, this.scene.weather.snowAtFocus, this.scene.controller.dist);
    this.acc += dt;
    if (this.acc > 0.25) {
      this.acc = 0;
      this.hud.update();
      this.mobileControls.setNotificationCount(this.hud.unreadNotificationCount());
      this.sandbox.sync();
    }
  }
}

export type { Severity };
