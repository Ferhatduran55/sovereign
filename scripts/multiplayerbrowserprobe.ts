/** Real-browser host/guest smoke test; set CHROMIUM_PATH to a runnable Chromium executable. */
import { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { createServer } from 'vite';

interface GuestCommandFrame {
  type: 'guest-command';
  sequence: number;
  command: { type: string; ids: number[] };
}

declare global {
  interface Window {
    __sovereignGuestCommands?: GuestCommandFrame[];
  }
}

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--enable-webgl',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
];
const errors: string[] = [];

function captureBrowserErrors(page: Page, role: string): void {
  page.on('pageerror', (error) => errors.push(`${role} page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${role} console: ${message.text()}`);
  });
}

async function setRange(page: Page, index: number, value: number): Promise<void> {
  await page.locator('input[type="range"]').nth(index).evaluate((node, next) => {
    const input = node as HTMLInputElement;
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function startHostMatch(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'New Game' }).click();
  await page.locator('select').nth(3).selectOption('small');
  // A host plus two browser guests needs at least two non-host realms in this live smoke test.
  await setRange(page, 3, 2);
  await setRange(page, 6, 8);
  await setRange(page, 7, 1);
  await page.getByRole('button', { name: 'Start LAN Host Match' }).click();
  const offer = page.locator('textarea[aria-label="Your connection code"]');
  await offer.waitFor({ timeout: 240_000 });
  return offer.inputValue();
}

async function createAdditionalHostInvite(host: Page): Promise<string> {
  await host.getByRole('button', { name: 'Create another guest invite' }).evaluate((button) => (button as HTMLButtonElement).click());
  const offer = host.locator('textarea[aria-label="Your connection code"]').nth(1);
  await offer.waitFor({ state: 'visible', timeout: 60_000 });
  return offer.inputValue();
}

async function connectGuest(host: Page, guest: Page, offer: string, inviteIndex = 0): Promise<void> {
  await guest.getByRole('button', { name: 'Join LAN Game' }).click();
  await guest.locator('textarea[aria-label="Host offer"]').fill(offer);
  await guest.getByRole('button', { name: 'Generate Answer' }).click();
  const answer = guest.locator('textarea[aria-label="Your connection code"]');
  await answer.waitFor({ timeout: 60_000 });
  const hostAnswer = host.locator('textarea[aria-label="Guest answer"]').nth(inviteIndex);
  try {
    await hostAnswer.waitFor({ state: 'visible', timeout: 60_000 });
  } catch (error) {
    const [hostStatus, hostFields, inviteCount] = await Promise.all([
      host.locator('.lan-test-status').allTextContents(),
      host.locator('textarea').evaluateAll((fields) => fields.map((field) => ({ label: field.getAttribute('aria-label'), valueLength: (field as HTMLTextAreaElement).value.length }))),
      host.locator('.lan-host-invite').count(),
    ]);
    throw new Error(`host answer field ${inviteIndex + 1} missing; status=${JSON.stringify(hostStatus)}; fields=${JSON.stringify(hostFields)}; invites=${inviteCount}; browser errors=${errors.join(' | ')}; cause=${error instanceof Error ? error.message : String(error)}`);
  }
  await hostAnswer.fill(await answer.inputValue(), { timeout: 60_000 });
  // The browser canvas is continuously animated, so invoke the stable UI button action directly.
  await host.getByRole('button', { name: 'Apply Guest Answer' }).nth(inviteIndex).evaluate((button) => (button as HTMLButtonElement).click());
  await guest.waitForFunction(() => document.querySelector('.lan-game-lobby-title') !== null, null, { timeout: 60_000 });
  const ready = guest.locator('.lan-game-seat input[type="checkbox"]');
  await ready.waitFor({ timeout: 30_000 });
  await ready.check();
}

async function startLobbyMatch(host: Page): Promise<void> {
  const startButton = host.getByRole('button', { name: 'Lock roster and start match' });
  await host.waitForFunction(() => {
    const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Lock roster and start match');
    return button !== undefined && !button.disabled;
  }, null, { timeout: 60_000 });
  await startButton.click({ force: true });
}

async function waitForGuestMap(host: Page, guest: Page, inviteIndex: number): Promise<void> {
  // Geometry is sent only after the host receives the exact snapshot ACK, so map-ready proves
  // the snapshot ACK gate advanced even if the host status text is rerendered during UI updates.
  try {
    await guest.waitForFunction(() => document.querySelector('.lan-test-status')?.textContent?.includes('Shared map loaded') ?? false, null, { timeout: 60_000 });
  } catch (error) {
    const [guestStatus, hostStatus] = await Promise.all([
      guest.locator('.lan-test-status').allTextContents(),
      host.locator('.lan-test-status').allTextContents(),
    ]);
    throw new Error(`guest ${inviteIndex + 1} map timeout; guest statuses=${JSON.stringify(guestStatus)}; host statuses=${JSON.stringify(hostStatus)}; browser errors=${errors.join(' | ')}; cause=${error instanceof Error ? error.message : String(error)}`);
  }
}

async function issueGuestMove(page: Page): Promise<GuestCommandFrame> {
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      code: 'KeyA', key: 'a', ctrlKey: true, bubbles: true, cancelable: true,
    }));
    const canvas = document.querySelector<HTMLCanvasElement>('.game-canvas');
    if (!canvas) throw new Error('guest canvas is missing');
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('contextmenu', {
      button: 2,
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * 0.52,
      clientY: rect.top + rect.height * 0.55,
    }));
  });
  await page.waitForTimeout(1_000);
  const observed = await page.evaluate(() => ({
    status: document.querySelector('.lan-test-status')?.textContent ?? '',
    commands: window.__sovereignGuestCommands ?? [],
    activeElement: document.activeElement?.tagName ?? '',
  }));
  if (observed.commands.length === 0) throw new Error(`guest move was not sent; browser state: ${JSON.stringify(observed)}`);
  await page.waitForFunction(() => document.querySelector('.lan-test-status')?.textContent?.includes('accepted') ?? false, null, { timeout: 30_000 });
  const frame = await page.evaluate(() => window.__sovereignGuestCommands?.[0] ?? null);
  if (!frame || frame.command.type !== 'move' || frame.command.ids.length === 0 || frame.sequence !== 1) {
    throw new Error('guest UI did not produce its expected host-authorized move command');
  }
  return frame;
}

async function runBrowserProbe(url: string, executablePath: string): Promise<void> {
  let hostBrowser: Browser | null = null;
  let guestBrowser: Browser | null = null;
  let secondGuestBrowser: Browser | null = null;
  try {
    hostBrowser = await chromium.launch({ headless: true, executablePath, args: LAUNCH_ARGS });
    guestBrowser = await chromium.launch({ headless: true, executablePath, args: LAUNCH_ARGS });
    secondGuestBrowser = await chromium.launch({ headless: true, executablePath, args: LAUNCH_ARGS });
    const hostContext = await hostBrowser.newContext({ viewport: { width: 1365, height: 900 } });
    const guestContext = await guestBrowser.newContext({ viewport: { width: 1365, height: 900 } });
    const secondGuestContext = await secondGuestBrowser.newContext({ viewport: { width: 1365, height: 900 } });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const secondGuest = await secondGuestContext.newPage();
    await guest.addInitScript(() => {
      window.__sovereignGuestCommands = [];
      const originalSend = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data: string | Blob | ArrayBuffer | ArrayBufferView): void {
        if (typeof data === 'string') {
          try {
            const frame = JSON.parse(data) as GuestCommandFrame;
            if (frame.type === 'guest-command') window.__sovereignGuestCommands?.push(frame);
          } catch {
            // The session transport performs the authoritative frame validation.
          }
        }
        Reflect.apply(originalSend, this, [data]);
      };
    });
    await secondGuest.addInitScript(() => {
      window.__sovereignGuestCommands = [];
      const originalSend = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data: string | Blob | ArrayBuffer | ArrayBufferView): void {
        if (typeof data === 'string') {
          try {
            const frame = JSON.parse(data) as GuestCommandFrame;
            if (frame.type === 'guest-command') window.__sovereignGuestCommands?.push(frame);
          } catch {
            // The session transport performs the authoritative frame validation.
          }
        }
        Reflect.apply(originalSend, this, [data]);
      };
    });
    captureBrowserErrors(host, 'host');
    captureBrowserErrors(guest, 'guest-1');
    captureBrowserErrors(secondGuest, 'guest-2');
    await Promise.all([
      host.goto(url, { waitUntil: 'domcontentloaded' }),
      guest.goto(url, { waitUntil: 'domcontentloaded' }),
      secondGuest.goto(url, { waitUntil: 'domcontentloaded' }),
    ]);
    const support = await Promise.all([guest, secondGuest].map((page) => page.evaluate(() => ({ secure: isSecureContext, rtc: typeof RTCPeerConnection === 'function' }))));
    if (support.some((result) => !result.secure || !result.rtc)) throw new Error('browser does not expose secure-origin WebRTC');
    const offer = await startHostMatch(host);
    console.log('BROWSER: host offer ready');
    await connectGuest(host, guest, offer);
    console.log('BROWSER: first guest joined and is ready');
    const secondOffer = await createAdditionalHostInvite(host);
    console.log('BROWSER: second host invite ready');
    await connectGuest(host, secondGuest, secondOffer, 1);
    console.log('BROWSER: second guest joined and is ready');
    await startLobbyMatch(host);
    console.log('BROWSER: host locked the roster and started the match');
    await Promise.all([waitForGuestMap(host, guest, 0), waitForGuestMap(host, secondGuest, 1)]);
    console.log('BROWSER: both guests received the map');
    const [command, secondCommand] = await Promise.all([issueGuestMove(guest), issueGuestMove(secondGuest)]);
    console.log('BROWSER: both guest commands acknowledged');
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(`BROWSER: PASS — three Chromium processes connected with two independent guest seats; both received the map and a host-accepted move (sequences ${command.sequence}/${secondCommand.sequence}, armies ${command.command.ids.length}/${secondCommand.command.ids.length}).`);
  } finally {
    await Promise.all([hostBrowser?.close(), guestBrowser?.close(), secondGuestBrowser?.close()]);
  }
}

async function main(): Promise<void> {
  const executablePath = process.env.CHROMIUM_PATH;
  if (!executablePath) throw new Error('Set CHROMIUM_PATH to a locally installed Chromium executable.');
  const server = await createServer({
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('Vite did not bind a TCP port.');
    await runBrowserProbe(`http://127.0.0.1:${(address as AddressInfo).port}`, executablePath);
  } finally {
    await server.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
