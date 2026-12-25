// Zero-dependency Web Audio API sound effects synthesizer for game-show drama

class SoundFX {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
  }

  _tone(freq, duration, { type = 'sine', gain = 0.18, delay = 0, endFreq = null } = {}) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  play(name) {
    if (!this.enabled) return;
    switch (name) {
      case 'buzz':
        // Crisp bright game-show buzzer hit
        this._tone(587.33, 0.14, { type: 'sawtooth', gain: 0.13 });
        this._tone(880, 0.24, { type: 'triangle', gain: 0.18, delay: 0.05 });
        break;
      case 'arm':
        this._tone(523.25, 0.09, { type: 'sine', gain: 0.10 });
        this._tone(783.99, 0.12, { type: 'sine', gain: 0.10, delay: 0.06 });
        break;
      case 'correct':
        this._tone(523.25, 0.16, { type: 'triangle', gain: 0.16, delay: 0 });
        this._tone(659.25, 0.16, { type: 'triangle', gain: 0.16, delay: 0.09 });
        this._tone(783.99, 0.28, { type: 'triangle', gain: 0.18, delay: 0.18 });
        break;
      case 'power':
        this._tone(523.25, 0.12, { type: 'triangle', gain: 0.16, delay: 0 });
        this._tone(659.25, 0.12, { type: 'triangle', gain: 0.16, delay: 0.07 });
        this._tone(783.99, 0.14, { type: 'triangle', gain: 0.17, delay: 0.14 });
        this._tone(1046.5, 0.42, { type: 'triangle', gain: 0.20, delay: 0.22 });
        break;
      case 'wrong':
        this._tone(185, 0.24, { type: 'sawtooth', gain: 0.14, endFreq: 130 });
        this._tone(146, 0.34, { type: 'sawtooth', gain: 0.14, delay: 0.14, endFreq: 95 });
        break;
      case 'timeout':
        this._tone(220, 0.32, { type: 'square', gain: 0.09, delay: 0 });
        this._tone(174.61, 0.42, { type: 'square', gain: 0.09, delay: 0.26 });
        break;
      case 'dailyDouble':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
          this._tone(f, 0.22, { type: 'triangle', gain: 0.15, delay: idx * 0.065 });
        });
        break;
      case 'fanfare':
        [523.25, 523.25, 659.25, 783.99, 659.25, 1046.5].forEach((f, idx) => {
          const delays = [0, 0.14, 0.28, 0.44, 0.62, 0.78];
          const durs = [0.12, 0.12, 0.14, 0.16, 0.14, 0.6];
          this._tone(f, durs[idx], { type: 'triangle', gain: 0.17, delay: delays[idx] });
        });
        break;
      default:
        break;
    }
  }
}

export const sfx = new SoundFX();
