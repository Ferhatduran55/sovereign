/** Exercise the real Chronicle drawer's all-events, category, and event-type filters in the DOM. */
import { installDom } from './smoke/dom';

installDom({ mode: 'ok' });
const host = document.createElement('div');
document.body.append(host);

const { createServer } = await import('vite');
const server = await createServer({ configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } });
const watchdog = setTimeout(() => {
  console.log('FAIL: Chronicle probe timed out');
  process.exit(1);
}, 30000);
watchdog.unref?.();

let failures = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

try {
  const ui = await server.ssrLoadModule('/src/ui/HudOverlay.ts') as typeof import('../src/ui/HudOverlay');
  const state: { speed: number; day: number; paused: boolean; drawer: 'log' | null; mapMode: 'terrain' } = {
    speed: 1, day: 0, paused: false, drawer: null, mapMode: 'terrain',
  };
  const subscriptions: { pick: (s: typeof state) => unknown; last: unknown; fn: (value: any) => void }[] = [];
  const uiState = {
    get: () => state,
    select<T>(pick: (s: typeof state) => T, fn: (value: T) => void): () => void {
      const item = { pick, last: pick(state), fn };
      subscriptions.push(item);
      return () => { const index = subscriptions.indexOf(item); if (index >= 0) subscriptions.splice(index, 1); };
    },
    set(patch: Partial<typeof state>): void {
      Object.assign(state, patch);
      for (const item of [...subscriptions]) {
        const value = item.pick(state);
        if (!Object.is(value, item.last)) { item.last = value; item.fn(value); }
      }
    },
  };
  const events = [
    { id: 1, tick: 10, kind: 'tax', realm: 0, other: -1, province: -1, severity: 'info', params: { gold: 12 } },
    { id: 2, tick: 20, kind: 'taxSent', realm: 0, other: -1, province: -1, severity: 'info', params: { gold: 15 } },
    { id: 3, tick: 30, kind: 'war', realm: 0, other: 1, province: -1, severity: 'warn', params: { a: 'Alder', d: 'Briar' } },
    { id: 4, tick: 40, kind: 'courier', realm: 0, other: -1, province: -1, severity: 'good', params: { payload: 'gold', province: 'Highgate', gold: 25 } },
  ] as unknown as import('../src/shared/types/events').EventLogEntry[];
  const geoProvinces = [
    { id: 0, name: 'Capital City', settlement: 'city', hubCity: 0, x: 100, z: 100 },
    { id: 1, name: 'North Village', settlement: 'village', hubCity: 0, x: 120, z: 100 },
    { id: 2, name: 'Empty Field', settlement: 'none', hubCity: 0, x: 130, z: 100 },
  ];
  const buildings = { irrigation: 0, roads: 0, walls: 0, watchtower: 0, market: 1 };
  const provinceStates = [
    { id: 0, owner: 0, controller: 0, siegeId: -1, heldTax: 30, buildings },
    { id: 1, owner: 0, controller: 0, siegeId: -1, heldTax: 12, buildings },
    { id: 2, owner: 0, controller: 0, siegeId: -1, heldTax: 999, buildings },
  ];
  const cw = {
    playerRealm: 0, player: { capital: 0, heroArmyId: -1 }, events, provinces: provinceStates,
    couriers: new Map(), armies: new Map(), battles: new Map(), sieges: new Map(), corps: new Map(),
  };
  const scene = { renderer: { domElement: document.createElement('canvas') } };
  const api = {
    cw, scene, ui: uiState, geo: () => ({ provinces: geoProvinces }),
    focusOn: () => {}, selectProvince: () => {}, selectEntity: () => {}, selectArmies: () => {}, clearSelection: () => {},
    send: () => {}, toast: () => {}, sfx: () => {}, openModal: () => {}, closeModal: () => {}, openPause: () => {},
    openCouncil: () => {}, guestView: () => false, subscribe: () => () => {}, routeMode: 'fastest', settings: () => ({}),
  } as unknown as import('../src/ui/GameApi').GameApi;
  const hud = new ui.HudOverlay(host, api);
  hud.renderDrawer('log');

  const category = (): HTMLSelectElement => host.querySelector('.log-filters .field:first-child select') as HTMLSelectElement;
  const kind = (): HTMLSelectElement => host.querySelector('.log-filters .field:last-child select') as HTMLSelectElement;
  const rows = (): number => host.querySelectorAll('.drawer-body .log-row').length;
  check('Chronicle defaults to an all-events view', category().value === 'all' && rows() === events.length);
  check('category filter offers all events and selectable categories',
    [...category().options].some((option) => option.value === 'all' && option.textContent === 'All events') &&
    ['military', 'diplomacy', 'economy', 'couriers', 'settlements', 'court', 'other'].every((value) => [...category().options].some((option) => option.value === value)));

  category().value = 'economy';
  category().dispatchEvent(new Event('change', { bubbles: true }));
  check('economy category filters to the economy events', category().value === 'economy' && rows() === 2);
  check('event-type filter offers only kinds in the selected category',
    [...kind().options].some((option) => option.value === 'tax') &&
    [...kind().options].some((option) => option.value === 'taxSent') &&
    ![...kind().options].some((option) => option.value === 'war'));

  kind().value = 'taxSent';
  kind().dispatchEvent(new Event('change', { bubbles: true }));
  check('specific event type narrows the active category', kind().value === 'taxSent' && rows() === 1);

  category().value = 'all';
  category().dispatchEvent(new Event('change', { bubbles: true }));
  check('returning to all events resets the type filter and restores the full timeline',
    category().value === 'all' && kind().value === 'all' && rows() === events.length);

  const allKinds = [...kind().options].map((option) => option.value);
  kind().value = 'war';
  kind().dispatchEvent(new Event('change', { bubbles: true }));
  check('event-type filter can select an individual event kind', allKinds.includes('war') && rows() === 1);

  hud.renderDrawer('couriers');
  const taxRow = host.querySelector('.tax-city-row');
  check('Couriers drawer groups village tax under its administering city',
    !!taxRow && taxRow.textContent?.includes('Capital City') && taxRow.textContent.includes('North Village') && taxRow.textContent.includes('42'));
  check('unsettled land is excluded from city tax attribution',
    !!taxRow && !taxRow.textContent?.includes('Empty Field') && taxRow.querySelector('.tax-city-count')?.textContent === '2');
} catch (error) {
  check(`Chronicle module and drawer render (${(error as Error).message})`, false);
}

clearTimeout(watchdog);
await server.close().catch(() => undefined);
console.log(failures === 0 ? 'CHRONICLE PROBE: PASS' : `CHRONICLE PROBE: FAIL (${failures} failed)`);
process.exitCode = failures === 0 ? 0 : 1;
