// ============================================================================
// PROCEDURAL WEB AUDIO SYNTHESIZER (FACTION-WEIGHTED SFX, WEBVIEW-SAFE)
// ============================================================================
import { clamp } from './state.js';

export const sfx = {
  ctx: null,
  muted: false,
  init() {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        this.ctx.resume().catch(() => {});
      }
    } catch (_) {
      this.ctx = null;
    }
  },
  _tone(type, f0, f1, dur, vol, delay = 0) {
    if (!this.ctx || this.muted) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, f0), t0);
      if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      gain.gain.setValueAtTime(Math.max(0.0001, vol), t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    } catch (_) {
      // Ignore WebView audio scheduling failures so gameplay never blocks
    }
  },
  play(kind, vol = 0.8, side = null) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;
    const v = clamp(vol, 0.1, 1.0);
    // Solar weapons are brighter; Hegemony weapons carry a heavier, harsher undertone.
    const factionPitch = side === 'E' ? 0.82 : 1.08;
    if (kind === 'laser') {
      this._tone(side === 'E' ? 'square' : 'sawtooth', 1420 * factionPitch, 260 * factionPitch, 0.08, 0.045 * v);
      this._tone('sawtooth', 1420 * factionPitch, 260 * factionPitch, 0.08, 0.08 * v);
    } else if (kind === 'cannon') {
      this._tone(side === 'E' ? 'square' : 'sawtooth', 320 * factionPitch, 68 * factionPitch, 0.14, 0.12 * v);
      this._tone('square', 680, 140, 0.07, 0.06 * v);
    } else if (kind === 'plasma') {
      this._tone(side === 'E' ? 'sawtooth' : 'triangle', 760 * factionPitch, 180 * factionPitch, 0.12, 0.10 * v);
    } else if (kind === 'hit') {
      this._tone('square', 190, 60, 0.06, 0.08 * v);
    } else if (kind === 'explode') {
      this._tone('sawtooth', 140, 32, 0.28, 0.16 * v);
      this._tone('square', 90, 28, 0.24, 0.10 * v, 0.02);
    } else if (kind === 'dash') {
      this._tone('triangle', 260, 620, 0.10, 0.09 * v);
    } else if (kind === 'capture') {
      this._tone('sine', 523, 784, 0.14, 0.11 * v);
      this._tone('sine', 784, 1046, 0.18, 0.11 * v, 0.08);
    } else if (kind === 'swap') {
      this._tone('sine', 440, 660, 0.07, 0.07 * v);
    } else if (kind === 'jump') {
      this._tone('triangle', 220, 880, 0.16, 0.09 * v);
      this._tone('sine', 440, 180, 0.18, 0.06 * v, 0.04);
    } else if (kind === 'bombard') {
      this._tone('sawtooth', 180, 42, 0.26, 0.14 * v);
      this._tone('square', 120, 36, 0.22, 0.09 * v, 0.05);
    }
  }
};
