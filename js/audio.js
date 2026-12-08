(function (global) {
  "use strict";

  class NavalAudio {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    _ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        try {
          this.ctx = new AudioCtx();
        } catch {
          return null;
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setEnabled(val) {
      this.enabled = Boolean(val);
    }

    _tone(freq, endFreq, duration, type = "sine", gainVal = 0.14, delay = 0) {
      const ctx = this._ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    _noise(duration, filterFreq = 900, gainVal = 0.18, delay = 0, filterType = "lowpass") {
      const ctx = this._ensureContext();
      if (!ctx) return;
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, ctx.currentTime + delay);

      const gain = ctx.createGain();
      const start = ctx.currentTime + delay;
      gain.gain.setValueAtTime(gainVal, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start(start);
      source.stop(start + duration + 0.02);
    }

    playPlaceShip() {
      this._tone(240, 360, 0.09, "triangle", 0.12);
    }

    playRotate() {
      this._tone(420, 520, 0.06, "sine", 0.08);
    }

    playTick(urgent = false) {
      this._tone(urgent ? 880 : 620, urgent ? 820 : 600, 0.05, "sine", urgent ? 0.1 : 0.05);
    }

    playCorrect() {
      this._tone(523.25, 523.25, 0.12, "triangle", 0.14, 0);
      this._tone(659.25, 659.25, 0.12, "triangle", 0.14, 0.09);
      this._tone(783.99, 783.99, 0.22, "triangle", 0.16, 0.18);
    }

    playWrong() {
      this._tone(250, 190, 0.18, "sawtooth", 0.1, 0);
      this._tone(185, 130, 0.24, "sawtooth", 0.1, 0.14);
    }

    playCannonLaunch() {
      this._tone(170, 55, 0.22, "triangle", 0.2);
      this._noise(0.18, 700, 0.14, 0, "lowpass");
    }

    playSplashMiss() {
      this._noise(0.35, 1400, 0.16, 0, "bandpass");
      this._tone(320, 120, 0.18, "sine", 0.08, 0.02);
    }

    playHitShip() {
      this._noise(0.32, 1100, 0.24, 0, "lowpass");
      this._tone(140, 48, 0.28, "sawtooth", 0.18, 0);
      this._tone(440, 620, 0.16, "triangle", 0.1, 0.08);
    }

    playShipExplode() {
      this._noise(0.7, 850, 0.32, 0, "lowpass");
      this._tone(110, 32, 0.55, "sawtooth", 0.24, 0);
      this._noise(0.55, 650, 0.26, 0.16, "lowpass");
      this._tone(95, 28, 0.5, "square", 0.16, 0.18);
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this._tone(n, n, idx === 3 ? 0.45 : 0.16, "triangle", 0.16, idx * 0.12);
      });
    }

    playHopeStarCutIn() {
      // Dramatic anime cut-in slash + heroic rising fanfare chord
      this._noise(0.28, 2200, 0.22, 0, "bandpass");
      this._tone(180, 740, 0.22, "sawtooth", 0.12, 0);
      this._tone(392.0, 392.0, 0.14, "triangle", 0.16, 0.08);
      this._tone(493.88, 493.88, 0.16, "triangle", 0.16, 0.16);
      this._tone(587.33, 587.33, 0.18, "triangle", 0.17, 0.24);
      this._tone(783.99, 783.99, 0.55, "triangle", 0.2, 0.34);
      this._tone(1174.66, 1174.66, 0.5, "sine", 0.12, 0.36);
    }

    playGrenadeLaunch() {
      this._tone(210, 68, 0.28, "sawtooth", 0.2, 0);
      this._noise(0.26, 950, 0.18, 0, "lowpass");
    }

    playGrenadeBlast() {
      this._noise(0.85, 780, 0.34, 0, "lowpass");
      this._tone(125, 28, 0.6, "sawtooth", 0.25, 0);
      this._noise(0.5, 1300, 0.22, 0.14, "bandpass");
    }
  }

  global.NavalAudio = new NavalAudio();
})(window);
