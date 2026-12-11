/** Verify absolute HUD cards stay anchored after the design skin's generic .panel rule is applied. */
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
if (!panelPosition || !infoRule || !cityRule) throw new Error('Could not find the panel and anchor CSS rules.');
const style = document.createElement('style');
// Keep the real generic panel position and component anchor rules, but isolate them from unrelated
// theme CSS so this probe focuses on the selector-specificity regression under test.
style.textContent = `.panel { position: ${panelPosition}; }\n${infoRule}\n${cityRule}`;
document.head.append(style);

const ui = document.createElement('div');
ui.className = 'ui-root';
const info = document.createElement('section');
info.className = 'infobox panel';
const city = document.createElement('section');
city.className = 'citybox panel';
ui.append(info, city);
document.body.append(ui);

const infoStyle = window.getComputedStyle(info);
const cityStyle = window.getComputedStyle(city);
check('context info panel wins the skin .panel positioning cascade', infoStyle.position === 'absolute');
check('context info panel is anchored bottom-left', infoStyle.left === '10px' && infoStyle.bottom === '10px');
check('city action panel also remains absolutely positioned', cityStyle.position === 'absolute');
check('city action panel keeps its side-by-side bottom anchor', cityStyle.left === '400px' && cityStyle.bottom === '10px');

console.log(`UI PANEL POSITION PROBE: PASS (${checks.length} checks)`);
