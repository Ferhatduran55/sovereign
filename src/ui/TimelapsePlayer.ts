/** End-game 30-second historical documentary: replays territorial snapshots on a map canvas with captions. */
import { START_YEAR } from '../shared/types/world';
import { formatDate, onLanguageChange, t, tt } from '../shared/i18n';
import { clamp } from '../shared/util/math';
import { button, clear, div, el, span } from './dom';
import type { GameApi } from './GameApi';
import { describeEvent } from './format';

const N = 320;
const DURATION = 30000;

export class TimelapsePlayer {
  readonly root: HTMLElement;
  private box = div('modal timelapse-modal');
  private canvas = el('canvas', 'timelapse-canvas');
  private caption = div('tl-caption');
  private dateEl = div('tl-date');
  private prog = div('tl-prog');
  private raf = 0;
  private start = 0;
  private img: ImageData | null = null;
  private shade = new Float32Array(N * N);
  private pid = new Int32Array(N * N);
  private onClose: (() => void) | null = null;

  constructor(parent: HTMLElement, private api: GameApi) {
    this.root = div('overlay hidden', this.box);
    this.canvas.width = N;
    this.canvas.height = N;
    parent.append(this.root);
    onLanguageChange(() => this.renderChrome());
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  play(onClose: () => void): void {
    this.onClose = onClose;
    const geo = this.api.geo();
    const step = Math.sqrt(geo.raster.length) / N;
    const side = Math.floor(step * N);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N) * 1600;
        const z = ((j + 0.5) / N) * 1600;
        this.pid[j * N + i] = geo.raster[Math.floor((j + 0.5) * step) * side + Math.floor((i + 0.5) * step)]!;
        this.shade[j * N + i] = clamp(0.82 + (geo.hf.getHeight(x, z) - geo.hf.getHeight(x - 8, z - 8)) * 0.08 + geo.hf.getHeight(x, z) * 0.002, 0.55, 1.25);
      }
    this.root.classList.remove('hidden');
    this.renderChrome();
    this.start = performance.now();
    cancelAnimationFrame(this.raf);
    const loop = (): void => {
      const f = clamp((performance.now() - this.start) / DURATION, 0, 1);
      this.draw(f);
      if (f < 1 && this.isOpen) this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  close(): void {
    cancelAnimationFrame(this.raf);
    this.root.classList.add('hidden');
    this.onClose?.();
  }

  private renderChrome(): void {
    clear(this.box);
    const cw = this.api.cw;
    const v = cw.victory;
    this.box.append(
      el('h2', '', t('timelapse.title')),
      v ? div(`tl-result ${v.kind === 'defeat' ? 'bad' : v.winner === cw.playerRealm ? 'good' : 'bad'}`, v.kind === 'defeat' ? t('timelapse.defeat') : t('timelapse.victory', { name: cw.realms.get(v.winner)?.name ?? '?', kind: tt(`victory.${v.kind}`) })) : '',
      this.dateEl,
      this.canvas,
      div('tl-bar', this.prog),
      this.caption,
      div('row', button(t('timelapse.replay'), () => this.play(this.onClose ?? (() => undefined)), 'btn'), button(t('common.close'), () => this.close(), 'btn primary')),
    );
  }

  private draw(f: number): void {
    const cw = this.api.cw;
    const snaps = cw.snapshots;
    const snap = snaps.length ? snaps[Math.min(snaps.length - 1, Math.floor(f * snaps.length))]! : null;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    if (!this.img) this.img = ctx.createImageData(N, N);
    const d = this.img.data;
    for (let k = 0; k < N * N; k++) {
      const p = this.pid[k]!;
      const o = k * 4;
      if (p === 65535) {
        d[o] = 24;
        d[o + 1] = 52;
        d[o + 2] = 80;
      } else {
        // Guests intentionally receive no historical ownership snapshots. Their final frame is
        // drawn from the already-redacted mirror (current or last-known province ownership only).
        const owner = snap
          ? (snap.owners.charCodeAt(p) || 64) - 66
          : cw.provinces[p]?.owner ?? -1;
        const c = owner >= 0 ? cw.realmColor(owner) : 0x777777;
        const sh = this.shade[k]!;
        d[o] = clamp(((c >> 16) & 255) * 0.85 * sh, 0, 255);
        d[o + 1] = clamp(((c >> 8) & 255) * 0.85 * sh, 0, 255);
        d[o + 2] = clamp((c & 255) * 0.85 * sh, 0, 255);
      }
      d[o + 3] = 255;
    }
    ctx.putImageData(this.img, 0, 0);
    const frameTick = snap?.tick ?? cw.tick;
    this.dateEl.textContent = formatDate(Math.floor(frameTick / 10), START_YEAR);
    this.prog.style.width = `${Math.round(f * 100)}%`;
    const ev = [...cw.events].reverse().find((e) => e.tick <= frameTick && ['siegeEnd', 'conquest', 'peace', 'war', 'succession'].includes(e.kind));
    this.caption.textContent = ev ? describeEvent(ev, (id) => this.api.geo().provinces[id]?.name ?? '') : '';
    void span;
  }
}
