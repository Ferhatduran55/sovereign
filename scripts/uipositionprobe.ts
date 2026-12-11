/** Verify absolute panel anchors, modal stacking, and screen-space counter layering. */
import { readFileSync } from 'node:fs';
import { skinCss } from '../src/ui/design/skin';
import { installDom } from './smoke/dom';

installDom();

const checks: string[] = [];
function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

const indexCss = readFileSync('src/index.css', 'utf8').replace(/^@import[^\n]*\n/, '');
const skinPanelRule = skinCss().match(/\.surface,\s*\.panel,\s*\.modal,\s*\.menu-card\s*\{[^}]*\}/)?.[0];
const panelPosition = skinPanelRule?.match(/position:\s*([^;]+);/)?.[1];
const infoRule = indexCss.match(/\.ui-root\s*>\s*\.infobox\s*\{[^}]*\}/)?.[0];
const cityRule = indexCss.match(/\.ui-root\s*>\s*\.citybox\s*\{[^}]*\}/)?.[0];
const hudTopLeftRule = indexCss.match(/\.hud\s*>\s*\.hud-topleft\s*\{[^}]*\}/)?.[0];
const drawerRule = indexCss.match(/\.hud\s*>\s*\.drawer\s*\{[^}]*\}/)?.[0];
const counterRule = indexCss.match(/\.ui-root\s*>\s*\.counters\s*\{[^}]*\}/)?.[0];
const controlLayerRule = indexCss.match(/\.ui-root\s*>\s*\.infobox,\s*\.ui-root\s*>\s*\.citybox,\s*\.ui-root\s*>\s*\.sandbox,\s*\.ui-root\s*>\s*\.pins\s*\{[^}]*\}/)?.[0];
const drawerLayerRule = indexCss.match(/\.hud\s*>\s*\.drawer\s*\{\s*z-index:\s*20;\s*\}/)?.[0];
const overlayRule = indexCss.match(/\.overlay\s*\{[^}]*\}/)?.[0];
const pauseRule = indexCss.match(/\.pause-overlay\s*\{[^}]*\}/)?.[0];
const dialogRule = indexCss.match(/\.settings-overlay,\s*\.saveload-overlay\s*\{[^}]*\}/)?.[0];
if (!panelPosition || !infoRule || !cityRule || !hudTopLeftRule || !drawerRule || !counterRule || !controlLayerRule || !drawerLayerRule || !overlayRule || !pauseRule || !dialogRule) {
  throw new Error('Could not find the panel anchors, overlay stack, and layer rules.');
}

const style = document.createElement('style');
// Isolate the rules under test: retain the real generic .panel positioning and the component anchors,
// but avoid coupling the probe to unrelated theme selectors.
style.textContent = [
  `.panel { position: ${panelPosition}; }`, infoRule, cityRule, hudTopLeftRule, drawerRule, counterRule,
  controlLayerRule, drawerLayerRule, overlayRule, pauseRule, dialogRule,
].join('\n');
document.head.append(style);

const ui = document.createElement('div');
ui.className = 'ui-root';
const info = document.createElement('section');
info.className = 'infobox panel';
const city = document.createElement('section');
city.className = 'citybox panel';
const counters = document.createElement('div');
counters.className = 'counters';
ui.append(counters, info, city);
document.body.append(ui);

const hud = document.createElement('div');
hud.className = 'hud';
const hudTopLeft = document.createElement('section');
hudTopLeft.className = 'hud-topleft panel';
const drawer = document.createElement('section');
drawer.className = 'drawer panel';
hud.append(hudTopLeft, drawer);
document.body.append(hud);

const pause = document.createElement('div');
pause.className = 'overlay pause-overlay';
const settings = document.createElement('div');
settings.className = 'overlay settings-overlay';
const saveLoad = document.createElement('div');
saveLoad.className = 'overlay saveload-overlay';
document.body.append(pause, settings, saveLoad);

const infoStyle = window.getComputedStyle(info);
const cityStyle = window.getComputedStyle(city);
const hudTopLeftStyle = window.getComputedStyle(hudTopLeft);
const drawerStyle = window.getComputedStyle(drawer);
const counterStyle = window.getComputedStyle(counters);
const pauseStyle = window.getComputedStyle(pause);
const settingsStyle = window.getComputedStyle(settings);
const saveLoadStyle = window.getComputedStyle(saveLoad);
check('context info panel wins the skin .panel positioning cascade', infoStyle.position === 'absolute');
check('context info panel is anchored bottom-left', infoStyle.left === '10px' && infoStyle.bottom === '10px');
check('city action panel also remains absolutely positioned', cityStyle.position === 'absolute');
check('city action panel keeps its side-by-side bottom anchor', cityStyle.left === '400px' && cityStyle.bottom === '10px');
check('permanent realm/dynasty HUD remains at the upper-left', hudTopLeftStyle.position === 'absolute' && hudTopLeftStyle.left === '10px' && hudTopLeftStyle.top === '10px');
check('drawer is anchored inside the viewport instead of at a clipping edge',
  drawerStyle.position === 'absolute' && /right:\s*clamp\(24px,\s*3vw,\s*56px\)/.test(drawerRule));
check('drawer keeps its lower, inward viewport bounds', drawerStyle.top === '396px' && drawerStyle.bottom === '20px');
check('city and army counters are behind screen-space panels',
  Number(counterStyle.zIndex) < Number(window.getComputedStyle(info).zIndex));
check('HUD drawer sits above map counters', Number(drawerStyle.zIndex) > Number(counterStyle.zIndex));
check('Settings renders above Pause', Number(settingsStyle.zIndex) > Number(pauseStyle.zIndex));
check('Save/Load renders above Pause', Number(saveLoadStyle.zIndex) > Number(pauseStyle.zIndex));

console.log(`UI PANEL POSITION PROBE: PASS (${checks.length} checks)`);
