'use strict';

// The session clock and every cue use the same AudioContext time base.
class PracticeSound {
  constructor() {
    this.buffers = new Map();
    this.sources = new Set();
    this.pending = new Map();
    this.context = null;
    this.onInterrupt = () => {};
  }

  open() {
    if (navigator.audioSession) {
      try { navigator.audioSession.type = 'playback'; } catch { /* Optional on Safari. */ }
    }
    if (!this.context || this.context.state === 'closed') {
      const Context = window.AudioContext || window.webkitAudioContext;
      const ctx = this.context = new Context();
      this.music = ctx.createGain();
      this.breath = ctx.createGain();
      this.output = ctx.createAnalyser();
      this.output.fftSize = 1024;
      this.samples = new Float32Array(this.output.fftSize);
      this.music.connect(this.output);
      this.breath.connect(this.output);
      this.output.connect(ctx.destination);
      this.buffers.clear();
      this.pending.clear();
      ctx.onstatechange = () => {
        if (ctx === this.context && ctx.state !== 'running') this.onInterrupt();
      };
    }
    // Called synchronously by the Start/Continue button, before fetching or decoding.
    return this.context.resume();
  }

  async load(file) {
    if (this.buffers.has(file)) return this.buffers.get(file);
    if (!this.pending.has(file)) {
      this.pending.set(file, (async () => {
        const response = await fetch(file);
        if (!response.ok) throw new Error('Audio HTTP ' + response.status);
        const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
        if (!buffer.length || !Number.isFinite(buffer.duration)) throw new Error('Empty audio');
        this.buffers.set(file, buffer);
        return buffer;
      })().finally(() => this.pending.delete(file)));
    }
    return this.pending.get(file);
  }

  file(kind, seconds) {
    return 'breath-natural/' + (kind === 'in' ? 'inhale' : 'exhale') + '-' + seconds + '.wav';
  }

  async prepare(pattern, background) {
    if (background) await this.load('ambient-seamless.wav');
    if (pattern) {
      await this.load(this.file('in', pattern.i));
      await this.load(this.file('out', pattern.o));
    }
  }

  setLevel(node, value) {
    if (node) node.gain.setTargetAtTime(value, this.context.currentTime, .02);
  }

  play(buffer, output, at, position, duration, loop) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const envelope = ctx.createGain();
    source.buffer = buffer;
    source.loop = loop;
    const length = loop ? duration : Math.min(duration, buffer.duration - position);
    if (length <= .015) return;
    const fade = Math.min(loop ? .35 : .45, length / 3);
    const level = loop ? 1 : .85;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(level, at + fade);
    envelope.gain.setValueAtTime(level, at + length - fade);
    envelope.gain.linearRampToValueAtTime(0, at + length);
    source.connect(envelope).connect(output);
    const entry = {source, envelope, at, output};
    this.sources.add(entry);
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      this.sources.delete(entry);
    };
    source.start(at, position);
    source.stop(at + length);
  }

  startMusic(at, elapsed, remaining) {
    const buffer = this.buffers.get('ambient-seamless.wav');
    this.play(buffer, this.music, at, elapsed % buffer.duration, remaining, true);
  }

  cue(frame, at, remaining) {
    if (frame.name !== 'in' && frame.name !== 'out') return;
    const buffer = this.buffers.get(this.file(frame.name, frame.duration));
    // Each duration has its own natural recording. Playback rate stays at 1.
    this.play(buffer, this.breath, at, frame.pos, Math.min(remaining, frame.duration - frame.pos), false);
  }

  stop(output) {
    if (!this.context) return;
    const now = this.context.currentTime;
    for (const entry of this.sources) {
      if (output && entry.output !== output) continue;
      const {source, envelope, at} = entry;
      const g = envelope.gain;
      if (at > now) {
        source.stop(now);
      } else {
        if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now);
        else {
          const value = g.value;
          g.cancelScheduledValues(now);
          g.setValueAtTime(value, now);
        }
        g.linearRampToValueAtTime(0, now + .06);
        source.stop(now + .065);
      }
      this.sources.delete(entry);
    }
  }

  hasSignal() {
    this.output.getFloatTimeDomainData(this.samples);
    return this.samples.some(value => Math.abs(value) > .00001);
  }
}
