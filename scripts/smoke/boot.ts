/**
 * Boot smoke test: does the app shell survive startup in a real DOM, with and without WebGL?
 *
 * Written because `tsc + vite build` proved nothing about the browser: the shipped build threw
 * `THREE.WebGLRenderer: Error creating WebGL context` inside `new Game()`, React unmounted the
 * (empty) tree and the user got a single-colour screen with no explanation.
 *
 * The app is loaded through Vite's own transform pipeline (SSR mode) so `?worker&inline` and other
 * Vite-only imports resolve exactly like in the build.
 *
 * Usage: npx tsx scripts/smoke/boot.ts [ok|null|throw]
 */
import { glStats, installDom, rootEl } from './dom';

const level = (process.argv[2] ?? 'ok') as 'ok' | 'null' | 'throw' | 'stall';
// 'stall': the context is fine at start-up, then drawing starts failing (driver reset / lost device)
installDom(level === 'stall' ? { mode: 'ok', failAfter: 400 } : { mode: level });

const errors: string[] = [];
const stacks: string[] = [];
const origError = console.error.bind(console);
const origWarn = console.warn.bind(console);
console.error = (...a: unknown[]) => {
  errors.push(`error: ${a.map(String).join(' ')}`);
  if (process.env.SMOKE_TRACE) stacks.push(new Error('trace').stack ?? '');
};
console.warn = (...a: unknown[]) => {
  errors.push(`warn: ${a.map(String).join(' ')}`);
  if (process.env.SMOKE_TRACE) stacks.push(new Error('trace').stack ?? '');
};
process.on('uncaughtException', (e) => {
  errors.push(`uncaught: ${String((e as Error)?.message ?? e)}`);
  if (process.env.SMOKE_TRACE) stacks.push((e as Error)?.stack ?? String(e));
});
process.on('unhandledRejection', (e) => {
  errors.push(`rejected: ${String((e as Error)?.message ?? e)}`);
  if (process.env.SMOKE_TRACE) stacks.push((e as Error)?.stack ?? String(e));
});

// the game talks to a Web Worker; in Node there is none, so provide a no-op worker module
const stubWorker = {
  name: 'stub-worker',
  enforce: 'pre' as const,
  resolveId(id: string) {
    return id.includes('?worker') ? '\0stub-worker' : null;
  },
  load(id: string) {
    if (id === '\0stub-worker') {
      return 'export default class { onmessage = null; onerror = null; postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} }';
    }
    return null;
  },
};

const { createServer } = await import('vite');
const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
  plugins: [stubWorker],
});
// a stuck handle must not hang CI
const watchdog = setTimeout(() => {
  console.log('FAIL: boot smoke timed out');
  process.exit(1);
}, 45000);
watchdog.unref?.();

const mod = (await server.ssrLoadModule('/src/app/Game.ts')) as { startGame: (el: HTMLElement) => { dispose(): void } };

const root = rootEl();
let handle: { dispose(): void } | null = null;
let threw: string | null = null;
try {
  handle = mod.startGame(root);
} catch (e) {
  threw = (e as Error).message;
}
// let a few animation frames pass so the menu can mount (and, for 'stall', so drawing can fail)
const waitMs = level === 'stall' ? 1200 : 150;
const t0 = Date.now();
for (let waited = 0; waited < waitMs; waited += 300) {
  await new Promise((r) => setTimeout(r, 300));
  if (process.env.SMOKE_TRACE) console.log(`  t=${Date.now() - t0}ms glCalls=${glStats.calls}`);
}

const html = root.innerHTML;
const text = (root.textContent ?? '').trim();
const has = (needle: string): boolean => html.includes(needle) || text.toLowerCase().includes(needle.toLowerCase());

let failures = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

console.log(`\nboot smoke (webgl=${level})`);
console.log(`  glCalls=${glStats.calls} errors=${errors.length} first="${(errors[0] ?? '').slice(0, 80)}"`);
console.log(`  root children=${root.children.length} html=${html.length}B text="${text.slice(0, 80).replace(/\s+/g, ' ')}"`);

if (level === 'stall') {
  check('startGame() did not throw', threw === null);
  check('shell mounted before the failure', has('game-root'));
  check('a render-stall message is shown', has('render.stalled') || has('stopped responding') || has('yanıt vermiyor'));
} else if (level === 'ok') {
  check('startGame() did not throw', threw === null);
  check('game shell mounted (.game-root)', has('game-root'));
  check('canvas exists', has('<canvas'));
  check('menu is rendered (not a blank screen)', root.children.length > 0 && text.length > 0);
  check('no console errors during boot', errors.length === 0);
} else {
  check('startGame() did not throw', threw === null);
  check('a readable fallback message is shown', has('webgl') || has('desteklemiyor') || has('not supported'));
  check('the page is not blank (text visible)', text.length > 20);
}

if (errors.length && process.env.SMOKE_TRACE) console.log(`traces=${stacks.length}\n` + stacks.join('\n--\n'));
if (errors.length) {
  console.log('  console errors:');
  for (const e of errors.slice(0, 4)) console.log(`    · ${e.slice(0, 130)}`);
}
console.error = origError;
handle?.dispose();
await server.close().catch(() => undefined);
clearTimeout(watchdog);
console.log(failures === 0 ? 'PASS: boot smoke' : `FAIL: ${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
