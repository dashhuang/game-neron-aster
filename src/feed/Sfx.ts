/**
 * Sfx - WebAudio 合成音效（不用音频文件）
 * 信息流里接外壳的声音总线 parent.xdAudio.bus(window)（翻页不丢声）；单独打开时自己开 AudioContext。
 */

import { IN_FEED, feed } from './Feed';

type Bus = GainNode & { context: AudioContext };

function feedBus(): Bus | null {
  try {
    const p = parent as any;
    return IN_FEED && p.xdAudio ? p.xdAudio.bus(window) : null;
  } catch (_) {
    return null;
  }
}

class SfxEngine {
  ctx: AudioContext | null = null;
  out: AudioNode | null = null;
  master: GainNode | null = null;
  shared = false;
  muted = false;
  private noise: AudioBuffer | null = null;
  private lastAt: Record<string, number> = {};

  ensure(): void {
    if (!this.ctx) {
      const bus = feedBus();
      if (bus) {
        this.ctx = bus.context;
        this.out = bus;
        this.shared = true;
      } else {
        const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.out = this.ctx!.destination;
      }
      this.master = this.ctx!.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.out!);
    }
    if (!this.shared && this.ctx && this.ctx.state !== 'running' && !this.muted && feed.running) {
      this.ctx.resume().catch(() => {});
    }
  }

  pause(): void {
    if (this.ctx && !this.shared && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  state(): string {
    return this.ctx ? (this.shared ? 'bus:' : '') + this.ctx.state : 'none';
  }

  private ok(name: string, minGap: number): AudioContext | null {
    const c = this.ctx;
    if (!c || this.muted || c.state !== 'running' || !this.master) return null;
    const now = c.currentTime;
    if (now - (this.lastAt[name] ?? -1) < minGap) return null;
    this.lastAt[name] = now;
    return c;
  }

  private tone(c: AudioContext, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, at = 0): void {
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(c: AudioContext, dur: number, vol: number, freq: number, q = 0.8): void {
    if (!this.noise) {
      const len = Math.floor(c.sampleRate * 0.6);
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.15), t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  shoot(): void {
    const c = this.ok('shoot', 0.09);
    if (c) this.tone(c, 'square', 1250, 620, 0.05, 0.025);
  }
  hit(): void {
    const c = this.ok('hit', 0.045);
    if (c) this.tone(c, 'triangle', 420, 260, 0.05, 0.05);
  }
  explode(big = false): void {
    const c = this.ok(big ? 'boom' : 'pop', big ? 0.05 : 0.035);
    if (!c) return;
    this.burst(c, big ? 0.9 : 0.28, big ? 0.5 : 0.22, big ? 2400 : 3200);
    this.tone(c, 'sine', big ? 140 : 220, 40, big ? 0.7 : 0.22, big ? 0.4 : 0.14);
  }
  pickup(combo = 0): void {
    const c = this.ok('xp', 0.03);
    if (c) {
      const f = 880 * Math.pow(2, Math.min(12, combo % 13) / 12);
      this.tone(c, 'sine', f, f * 1.5, 0.07, 0.07);
    }
  }
  heal(): void {
    const c = this.ok('heal', 0.1);
    if (!c) return;
    [523, 659, 784].forEach((f, i) => this.tone(c, 'sine', f, f, 0.14, 0.12, i * 0.06));
  }
  levelUp(): void {
    const c = this.ok('lv', 0.2);
    if (!c) return;
    [523, 659, 784, 1047].forEach((f, i) => this.tone(c, 'triangle', f, f * 1.01, 0.16, 0.16, i * 0.07));
  }
  pick(): void {
    const c = this.ok('pick', 0.08);
    if (c) { this.tone(c, 'square', 660, 1320, 0.12, 0.08); this.tone(c, 'sine', 990, 1980, 0.18, 0.08, 0.05); }
  }
  hurt(): void {
    const c = this.ok('hurt', 0.12);
    if (!c) return;
    this.tone(c, 'sawtooth', 220, 70, 0.28, 0.2);
    this.burst(c, 0.2, 0.18, 1600);
  }
  combo(level: number): void {
    const c = this.ok('combo', 0.15);
    if (!c) return;
    const base = 660 + Math.min(6, level) * 60;
    this.tone(c, 'triangle', base, base * 2, 0.2, 0.12);
  }
  warn(): void {
    const c = this.ok('warn', 0.5);
    if (!c) return;
    [0, 0.32, 0.64].forEach(at => this.tone(c, 'sawtooth', 330, 300, 0.22, 0.12, at));
  }
  wave(): void {
    const c = this.ok('wave', 0.4);
    if (!c) return;
    this.tone(c, 'sine', 392, 784, 0.25, 0.1);
  }
  over(): void {
    const c = this.ok('over', 0.5);
    if (!c) return;
    [392, 330, 262, 196].forEach((f, i) => this.tone(c, 'triangle', f, f * 0.98, 0.26, 0.16, i * 0.13));
  }
}

export const sfx = new SfxEngine();
