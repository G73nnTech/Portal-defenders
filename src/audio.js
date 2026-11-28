/**
 * All sound is synthesised with the Web Audio API, so there are no audio files
 * to license or download. Creature sounds are positional (3D): you hear them
 * from the direction they are in.
 */
export class Sfx {
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // White noise buffer reused by shots, hits and rumbles.
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Detector hum: always running, volume follows the signal meter.
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humOsc = ctx.createOscillator();
    this.humOsc.type = 'triangle';
    this.humOsc.frequency.value = 220;
    this.humLfo = ctx.createOscillator();
    this.humLfo.frequency.value = 6;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 18;
    this.humLfo.connect(lfoGain).connect(this.humOsc.frequency);
    this.humOsc.connect(this.humGain).connect(this.master);
    this.humOsc.start();
    this.humLfo.start();
    this.tickTimer = 0;
  }

  get ok() { return !!this.ctx; }
  get now() { return this.ctx.currentTime; }

  setListener(pos, fwd, up) {
    if (!this.ok) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.now;
      l.positionX.setValueAtTime(pos.x, t); l.positionY.setValueAtTime(pos.y, t); l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fwd.x, t); l.forwardY.setValueAtTime(fwd.y, t); l.forwardZ.setValueAtTime(fwd.z, t);
      l.upX.setValueAtTime(up.x, t); l.upY.setValueAtTime(up.y, t); l.upZ.setValueAtTime(up.z, t);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  _out(pos) {
    if (!pos) return this.master;
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 0.8;
    p.rolloffFactor = 0.8;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }
    else p.setPosition(pos.x, pos.y, pos.z);
    p.connect(this.master);
    return p;
  }

  _env(dest, peak, attack, decay, t0 = this.now) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    g.connect(dest);
    return g;
  }

  _osc(type, f0, f1, dur, dest, peak, t0 = this.now) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    o.connect(this._env(dest, peak, 0.005, dur, t0));
    o.start(t0);
    o.stop(t0 + dur + 0.05);
    return o;
  }

  _noise(dur, dest, peak, filterType, f0, f1, t0 = this.now) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    s.connect(f).connect(this._env(dest, peak, 0.004, dur, t0));
    s.start(t0, Math.random() * 0.5);
    s.stop(t0 + dur + 0.05);
  }

  shot() {
    if (!this.ok) return;
    this._noise(0.14, this.master, 0.5, 'bandpass', 2400, 300);
    this._osc('square', 1300, 140, 0.12, this.master, 0.18);
    this._osc('sine', 180, 50, 0.16, this.master, 0.5);
  }

  empty() {
    if (!this.ok) return;
    this._osc('square', 2200, 1800, 0.03, this.master, 0.12);
  }

  reload() {
    if (!this.ok) return;
    const t = this.now;
    this._osc('square', 1800, 1500, 0.03, this.master, 0.15, t + 0.05);
    this._noise(0.08, this.master, 0.2, 'highpass', 3000, 2000, t + 0.3);
    this._osc('sawtooth', 200, 1600, 0.8, this.master, 0.08, t + 0.35);
    this._osc('square', 2400, 2000, 0.04, this.master, 0.18, t + 1.25);
  }

  reveal(pos) {
    if (!this.ok) return;
    const out = this._out(pos), t = this.now;
    for (let i = 0; i < 8; i++) {
      const f = 200 + Math.random() * 1400;
      this._osc('sawtooth', f, f * 0.7, 0.05, out, 0.2, t + i * 0.045);
    }
  }

  screech(pos) {
    if (!this.ok) return;
    const out = this._out(pos), t = this.now;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(500, t);
    o.frequency.exponentialRampToValueAtTime(1600, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.55);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 32;
    const vg = this.ctx.createGain();
    vg.gain.value = 120;
    vib.connect(vg).connect(o.frequency);
    o.connect(this._env(out, 0.22, 0.03, 0.55, t));
    o.start(t); vib.start(t);
    o.stop(t + 0.65); vib.stop(t + 0.65);
  }

  hit(pos) {
    if (!this.ok) return;
    const out = this._out(pos);
    this._osc('sine', 700, 90, 0.12, out, 0.45);
    this._noise(0.06, out, 0.3, 'highpass', 4000, 2000);
  }

  death(pos) {
    if (!this.ok) return;
    const out = this._out(pos);
    this._osc('triangle', 900, 60, 0.5, out, 0.35);
    this._osc('sawtooth', 300, 40, 0.4, out, 0.15);
    this._noise(0.35, out, 0.35, 'lowpass', 3000, 200);
  }

  attack(pos) {
    if (!this.ok) return;
    const out = this._out(pos);
    this._osc('sawtooth', 260, 90, 0.18, out, 0.25);
  }

  hurt() {
    if (!this.ok) return;
    this._osc('sine', 110, 35, 0.35, this.master, 0.8);
    this._noise(0.25, this.master, 0.5, 'lowpass', 1200, 100);
    this._noise(0.15, this.master, 0.25, 'highpass', 6000, 3000); // glass crack
  }

  portal(pos) {
    if (!this.ok) return;
    const out = this._out(pos), t = this.now;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise; s.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(80, t);
    f.frequency.exponentialRampToValueAtTime(900, t + 2.2);
    f.frequency.exponentialRampToValueAtTime(120, t + 3.2);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.2, t + 2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    s.connect(f).connect(g).connect(out);
    s.start(t); s.stop(t + 3.5);
    this._osc('sine', 40, 90, 2.5, this.master, 0.5, t);
    // local warning siren so you know something opened even if it is far away
    for (let i = 0; i < 3; i++) this._osc('square', 880, 660, 0.18, this.master, 0.08, t + i * 0.3);
  }

  waveClear() {
    if (!this.ok) return;
    const t = this.now;
    [523, 659, 784, 1047].forEach((f, i) => this._osc('triangle', f, f, 0.18, this.master, 0.2, t + i * 0.09));
  }

  gameOver() {
    if (!this.ok) return;
    const t = this.now;
    [440, 370, 311, 220].forEach((f, i) => this._osc('sawtooth', f, f * 0.98, 0.35, this.master, 0.15, t + i * 0.22));
  }

  /** level 0..1 from the detector; adds a geiger-style tick that speeds up. */
  setHum(level, dt) {
    if (!this.ok) return;
    const t = this.now;
    this.humGain.gain.setTargetAtTime(level * 0.07, t, 0.05);
    this.humOsc.frequency.setTargetAtTime(180 + level * 700, t, 0.05);
    if (level > 0.05) {
      this.tickTimer -= dt;
      if (this.tickTimer <= 0) {
        this._osc('square', 3000, 2500, 0.012, this.master, 0.06 + level * 0.1);
        this.tickTimer = 0.6 - level * 0.52;
      }
    }
  }
}
