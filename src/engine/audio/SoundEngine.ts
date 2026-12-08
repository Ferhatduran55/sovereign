/** Web Audio engine: procedural ambient wind/rain/birds and SFX (UI, hooves, horn, clash, coin). No external assets. */

export type SfxName = 'click' | 'horn' | 'hooves' | 'clash' | 'coin' | 'alert' | 'bell' | 'build';

export class SoundEngine {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private vol = { master: 0.7, ambient: 0.6, sfx: 0.8, mute: false };
  private birdTimer = 0;
  private hoofTimer = 0;
  private weather = { rain: 0, snow: 0, tierFactor: 1 };

  /** Must be called from a user gesture. */
  init(): void {
    if (this.ac) {
      void this.ac.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
    this.master = this.ac.createGain();
    this.ambientGain = this.ac.createGain();
    this.sfxGain = this.ac.createGain();
    this.ambientGain.connect(this.master);
    this.sfxGain.connect(this.master);
    this.master.connect(this.ac.destination);
    const len = this.ac.sampleRate * 2;
    this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = w * 0.5 + last * 3;
    }
    const mkLoop = (type: BiquadFilterType, freq: number, q: number): { src: AudioBufferSourceNode; gain: GainNode } => {
      const src = this.ac!.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = this.ac!.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = this.ac!.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(this.ambientGain!);
      src.start();
      return { src, gain: g };
    };
    this.windGain = mkLoop('lowpass', 420, 0.8).gain;
    this.rainGain = mkLoop('highpass', 2600, 0.4).gain;
    this.applyVolumes();
  }

  setVolumes(v: { master: number; ambient: number; sfx: number; mute: boolean }): void {
    this.vol = v;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.master || !this.ambientGain || !this.sfxGain) return;
    this.master.gain.value = this.vol.mute ? 0 : this.vol.master;
    this.ambientGain.gain.value = this.vol.ambient;
    this.sfxGain.gain.value = this.vol.sfx;
  }

  setWeather(rain: number, snow: number, camDist: number): void {
    this.weather.rain = rain;
    this.weather.snow = snow;
    this.weather.tierFactor = camDist < 300 ? 1 : camDist < 700 ? 0.55 : 0.3;
  }

  update(dt: number): void {
    if (!this.ac || !this.windGain || !this.rainGain) return;
    const t = this.ac.currentTime;
    const tf = this.weather.tierFactor;
    this.windGain.gain.setTargetAtTime((0.05 + this.weather.snow * 0.12 + this.weather.rain * 0.06) * tf, t, 0.5);
    this.rainGain.gain.setTargetAtTime(this.weather.rain * 0.09 * tf, t, 0.4);
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 2 + Math.random() * 6;
      if (this.weather.rain < 0.2 && this.weather.snow < 0.2 && tf > 0.5) this.chirp();
    }
  }

  private chirp(): void {
    if (!this.ac || !this.ambientGain) return;
    const t = this.ac.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = this.ac.createOscillator();
      const g = this.ac.createGain();
      o.type = 'sine';
      const f = 2400 + Math.random() * 1400;
      o.frequency.setValueAtTime(f, t + i * 0.11);
      o.frequency.exponentialRampToValueAtTime(f * 1.4, t + i * 0.11 + 0.07);
      g.gain.setValueAtTime(0, t + i * 0.11);
      g.gain.linearRampToValueAtTime(0.03, t + i * 0.11 + 0.02);
      g.gain.linearRampToValueAtTime(0, t + i * 0.11 + 0.09);
      o.connect(g);
      g.connect(this.ambientGain);
      o.start(t + i * 0.11);
      o.stop(t + i * 0.11 + 0.12);
    }
  }

  private noiseBurst(dur: number, freq: number, q: number, gain: number, delay = 0): void {
    if (!this.ac || !this.sfxGain || !this.noiseBuf) return;
    const t = this.ac.currentTime + delay;
    const s = this.ac.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ac.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.sfxGain);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, delay = 0, slide = 1): void {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime + delay;
    const o = this.ac.createOscillator();
    const g = this.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(name: SfxName): void {
    if (!this.ac) return;
    switch (name) {
      case 'click': this.tone(880, 0.06, 'triangle', 0.12, 0, 0.7); break;
      case 'coin': this.tone(1320, 0.08, 'square', 0.06); this.tone(1760, 0.14, 'square', 0.06, 0.07); break;
      case 'alert': this.tone(520, 0.18, 'sawtooth', 0.08); this.tone(390, 0.25, 'sawtooth', 0.08, 0.16); break;
      case 'bell': this.tone(660, 0.9, 'sine', 0.14); this.tone(1320, 0.7, 'sine', 0.05); break;
      case 'build': this.noiseBurst(0.1, 900, 2, 0.4); this.noiseBurst(0.1, 700, 2, 0.4, 0.14); break;
      case 'horn': this.tone(196, 1.1, 'sawtooth', 0.14, 0, 1.04); this.tone(294, 1.0, 'sawtooth', 0.08, 0.05, 1.03); break;
      case 'clash':
        for (let i = 0; i < 4; i++) this.noiseBurst(0.12, 2200 + Math.random() * 2000, 5, 0.5, i * 0.09);
        break;
      case 'hooves':
        if (performance.now() - this.hoofTimer < 400) break;
        this.hoofTimer = performance.now();
        for (let i = 0; i < 4; i++) this.noiseBurst(0.05, 300, 3, 0.45, i * 0.11);
        break;
    }
  }

  dispose(): void {
    void this.ac?.close();
    this.ac = null;
  }
}
