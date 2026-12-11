/** Verify the mobile toolbar, responsive layout hooks, and touch camera gestures without a browser GPU. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { RTSCameraController } from '../src/render/camera/RTSCameraController';
import { MobileControls } from '../src/ui/MobileControls';
import { installDom } from './smoke/dom';

installDom();
const checks: string[] = [];
function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

const css = readFileSync('src/index.css', 'utf8');
const skin = readFileSync('src/ui/design/skin.ts', 'utf8');
const counters = readFileSync('src/ui/MapCounters.ts', 'utf8');
const hud = readFileSync('src/ui/HudOverlay.ts', 'utf8');
const html = readFileSync('index.html', 'utf8');
check('mobile viewport enables safe-area insets', /viewport-fit=cover/.test(html));
check('compact and coarse-pointer layouts expose the touch toolbar', /@media \(max-width: 820px\), \(pointer: coarse\)/.test(css));
check('mobile overlays account for dynamic viewport and safe-area insets', /max-height: calc\(100dvh[^}]*safe-area-inset-bottom/.test(css));
check('map inspector and city actions move above the touch toolbar', /\.ui-root > \.infobox \{[^}]*var\(--mobile-dock-height\)/s.test(css) && /\.ui-root > \.citybox \{[^}]*var\(--mobile-dock-height\)/s.test(css));
check('mobile map disables browser gestures so two-finger camera input stays available', /\.game-canvas \{ touch-action: none; \}/.test(css));
check('compact map HUD uses parchment, engraved corner trim, and shared mobile surfaces', /mobile-parchment/.test(skin) && /parchBackground\(\)/.test(skin) && /mobile-parchment\.panel::before/.test(skin));
check('portrait HUD is isolated from landscape sizing and uses the reference rail plus two-tier dock', /@media \(max-width: 820px\) and \(orientation: portrait\), \(pointer: coarse\) and \(orientation: portrait\)/.test(css) && /height: min\(21vw, 174px\)/.test(css) && /--mobile-dock-height: min\(30\.8vw, 250px\)/.test(css) && /grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/.test(css) && /grid-template-columns: 1\.12fr 0\.58fr 0\.58fr 1fr 1\.15fr/.test(css));
check('reference minimap, compact time card, speed cluster and contextual card align to the portrait frame', /width: min\(31\.5vw, 270px\)/.test(css) && /top: 35\.8dvh/.test(css) && /top: calc\(max\(8px, env\(safe-area-inset-top, 0px\)\) \+ 21\.5vw\)/.test(css) && /width: min\(86vw, 700px\)/.test(css) && /\+ 6vw\); width: min\(86vw, 700px\); height: min\(12\.5vw, 100px\)/.test(css) && /mobile-parchment/.test(hud));
check('landscape touch mode retains a compact visible nav row and action grid', /\.mobile-nav-button \{[^}]*display: inline-flex[^}]*flex-direction: row/s.test(css) && /\.mobile-controls-row \{ display: grid; grid-template-columns: 1\.2fr 0\.55fr 0\.55fr 1fr 1\.2fr;/.test(css));
check('top rail exposes the crest, dynasty details, and compact resource icons', /hud-details-label/.test(hud) && /hud-extra-stat/.test(hud) && /hud\.provinces/.test(hud));
check('mobile time card includes play, accelerate, pause, speed options and tucked map modes', /transport-fast/.test(hud) && /speed-more/.test(hud) && /date-expanded/.test(hud) && /date-expander/.test(hud));
check('date and speed expanders expose accessible expanded state and live speed selection', /dateExpander\.setAttribute\('aria-expanded', String\(expanded\)\)/.test(hud) && /speedMore\?\.setAttribute\('aria-expanded'/.test(hud) && /querySelectorAll<HTMLButtonElement>\('\.speed \.sbtn\[data-speed\]'\)/.test(hud));
check('one-finger drag is wired to the army marquee while taps remain map clicks', !/if \(!d\.active \|\| d\.pointerType === 'touch'\) return/.test(counters) && !/if \(d\.pointerType === 'touch' && d\.active\) return/.test(counters) && /if \(!d\.active\) \{\s*if \(e\.target === canvas\) this\.onClickPick\?\.\(e\);/.test(counters) && /if \(ids\.length\) this\.api\.selectArmies\(ids, d\.shift\)/.test(counters));
check('touch controls meet a comfortable minimum target size', /button, select, input\[type=number\] \{ min-height: 42px; \}/.test(css));
check('mobile text fields remain selectable and avoid browser auto-zoom', /input, textarea \{ user-select: text; -webkit-user-select: text; -webkit-touch-callout: default; \}/.test(css) && /input\.text, select, input\[type=number\], textarea \{[^}]*font-size: 16px/.test(css));

const parent = document.createElement('div');
document.body.append(parent);
const calls = { notifications: 0, diplomacy: 0, city: 0, management: 0, trade: 0, action: 0, move: 0, zoomIn: 0, zoomOut: 0, details: 0, map: 0 };
const controls = new MobileControls(parent, {
  openNotifications: () => { calls.notifications++; },
  openDiplomacy: () => { calls.diplomacy++; },
  openCity: () => { calls.city++; },
  openManagement: () => { calls.management++; },
  openTrade: () => { calls.trade++; },
  openAction: () => { calls.action++; },
  toggleOrderMode: () => { calls.move++; },
  zoomIn: () => { calls.zoomIn++; },
  zoomOut: () => { calls.zoomOut++; },
  showDetails: () => { calls.details++; },
  showMap: () => { calls.map++; },
});
const move = controls.root.querySelector<HTMLButtonElement>('.mobile-move');
const zoomIn = controls.root.querySelector<HTMLButtonElement>('.mobile-zoom[aria-label="Zoom in"]');
const zoomOut = controls.root.querySelector<HTMLButtonElement>('.mobile-zoom[aria-label="Zoom out"]');
const details = controls.root.querySelector<HTMLButtonElement>('.mobile-details');
const showMap = controls.root.querySelector<HTMLButtonElement>('.mobile-map');
const navButtons = [...controls.root.querySelectorAll<HTMLButtonElement>('.mobile-nav-button')];
check('mobile dock is hidden outside an active game and has an accessible toolbar role', controls.root.classList.contains('hidden') && controls.root.getAttribute('role') === 'toolbar');
check('reference bottom dock has six navigation tiles and five map/order tools', navButtons.length === 6 && controls.root.querySelectorAll('.mobile-controls-row > button').length === 5);
controls.show();
check('mobile dock can be shown for a live match', !controls.root.classList.contains('hidden'));
navButtons.forEach((b) => b.click());
move?.click();
zoomIn?.click();
zoomOut?.click();
details?.click();
showMap?.click();
check('bottom navigation and map/order tools invoke their six navigation and five action handlers',
  calls.notifications === 1 && calls.diplomacy === 1 && calls.city === 1 && calls.management === 1 && calls.trade === 1 && calls.action === 1 &&
  calls.move === 1 && calls.zoomIn === 1 && calls.zoomOut === 1 && calls.details === 1 && calls.map === 1);
controls.setOrderMode(true);
check('move targeting is announced as a pressed action', move?.getAttribute('aria-pressed') === 'true' && move.classList.contains('active'));
controls.setNotificationCount(8);
check('notification badge reports unread events in the top navigation tile', controls.root.querySelector('.mobile-nav-badge')?.textContent === '8' && !controls.root.querySelector('.mobile-nav-badge')?.classList.contains('hidden'));
controls.dispose();

const canvas = document.createElement('canvas');
canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
Object.defineProperty(canvas, 'clientWidth', { value: 400 });
Object.defineProperty(canvas, 'clientHeight', { value: 300 });
const controller = new RTSCameraController(new THREE.PerspectiveCamera(), canvas);
function pointer(type: string, id: number, x: number, y: number, pointerType = 'touch'): PointerEvent {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: pointerType } });
  return event as unknown as PointerEvent;
}
const original = { x: controller.goal.x, z: controller.goal.z, dist: controller.goal.dist, yaw: controller.goal.yaw };
canvas.dispatchEvent(pointer('pointerdown', 1, 100, 100));
window.dispatchEvent(pointer('pointermove', 1, 132, 112));
check('one-finger drag leaves the strategy camera fixed for selection', controller.goal.x === original.x && controller.goal.z === original.z && controller.goal.dist === original.dist && controller.goal.yaw === original.yaw);
window.dispatchEvent(pointer('pointerup', 1, 132, 112));
const beforeTwoFinger = { x: controller.goal.x, z: controller.goal.z, dist: controller.goal.dist, yaw: controller.goal.yaw };
canvas.dispatchEvent(pointer('pointerdown', 2, 100, 100));
canvas.dispatchEvent(pointer('pointerdown', 3, 200, 100));
window.dispatchEvent(pointer('pointermove', 3, 250, 108));
check('two-finger midpoint movement pans the map', controller.goal.x !== beforeTwoFinger.x && controller.goal.z !== beforeTwoFinger.z);
check('two-finger pinch zooms and twist rotates the map', controller.goal.dist < beforeTwoFinger.dist && controller.goal.yaw !== beforeTwoFinger.yaw);
window.dispatchEvent(pointer('pointerup', 2, 100, 100));
window.dispatchEvent(pointer('pointerup', 3, 250, 108));
const beforeButtonZoom = controller.goal.dist;
controller.zoomBy(0.82);
check('on-screen zoom action changes camera distance', controller.goal.dist < beforeButtonZoom);
const beforeTap = { x: controller.goal.x, z: controller.goal.z };
canvas.dispatchEvent(pointer('pointerdown', 4, 180, 150));
window.dispatchEvent(pointer('pointerup', 4, 180, 150));
check('a stationary touch remains a tap instead of panning', controller.goal.x === beforeTap.x && controller.goal.z === beforeTap.z);
controller.dispose();

console.log(`MOBILE PROBE: PASS (${checks.length} checks)`);
