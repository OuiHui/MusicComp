import { PPQ, STEP_TICKS, TOTAL_STEPS } from '../core/constants';
import { state } from '../core/state';
import { midiToFreq } from '../core/theory';
import type { PitchedRole, SynthPatch, Track } from '../core/types';

interface ActiveVoice {
  stopAt: (when: number) => void;
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sidechainGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private laneReverbSends: Record<PitchedRole, GainNode | null> = {
    melody: null,
    harmony: null,
    bass: null,
  };
  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeVoices = new Set<ActiveVoice>();

  private playing = false;
  private schedulerId: number | null = null;
  private currentStep = 0;
  private nextStepTime = 0;
  /** Playhead progress in 0..1 across the 4-bar loop, kept smooth across BPM changes */
  private playheadProgress = 0;
  private lastClockTime = 0;

  private tdBuffer: Uint8Array<ArrayBuffer> | null = null;
  private fdBuffer: Uint8Array<ArrayBuffer> | null = null;

  public get isPlaying(): boolean {
    return this.playing;
  }

  public get audioContext(): AudioContext | null {
    return this.ctx;
  }

  public ensureInit(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = state.masterVolume;

    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;

    this.tdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.fdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.sidechainGain = this.ctx.createGain();
    this.sidechainGain.gain.value = 1.0;

    // Shared stereo impulse response for per-lane reverb sends
    this.reverbNode = this.ctx.createConvolver();
    const irLen = Math.floor(this.ctx.sampleRate * 1.45);
    const irBuf = this.ctx.createBuffer(2, irLen, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = irBuf.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.9);
      }
    }
    this.reverbNode.buffer = irBuf;

    const reverbOut = this.ctx.createGain();
    reverbOut.gain.value = 0.72;
    this.reverbNode.connect(reverbOut);
    reverbOut.connect(comp);

    // Per-lane reverb send nodes
    (['melody', 'harmony', 'bass'] as PitchedRole[]).forEach((role) => {
      const send = this.ctx!.createGain();
      send.gain.value = (state.tracks[role].synth.macros.space / 100) * 0.65;
      send.connect(this.reverbNode!);
      this.laneReverbSends[role] = send;
    });

    // Shared noise buffer for snare & hi-hat
    this.noiseBuffer = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const nData = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < nData.length; i++) nData[i] = Math.random() * 2 - 1;

    this.sidechainGain.connect(this.masterGain);
    this.masterGain.connect(comp);
    comp.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  public setMasterVolume(vol: number): void {
    state.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(state.masterVolume, this.ctx.currentTime, 0.015);
    }
  }

  public updateLaneReverb(role: PitchedRole, spacePct: number): void {
    const send = this.laneReverbSends[role];
    if (send && this.ctx) {
      send.gain.setTargetAtTime((spacePct / 100) * 0.65, this.ctx.currentTime, 0.02);
    }
  }

  public syncAllLaneReverbs(): void {
    (['melody', 'harmony', 'bass'] as PitchedRole[]).forEach((role) => {
      this.updateLaneReverb(role, state.tracks[role].synth.macros.space);
    });
  }

  public getTimeDomainData(): Uint8Array | null {
    if (!this.analyser || !this.tdBuffer) return null;
    this.analyser.getByteTimeDomainData(this.tdBuffer);
    return this.tdBuffer;
  }

  public getFrequencyData(): Uint8Array | null {
    if (!this.analyser || !this.fdBuffer) return null;
    this.analyser.getByteFrequencyData(this.fdBuffer);
    return this.fdBuffer;
  }

  public getPeakLevel(): number {
    const td = this.getTimeDomainData();
    if (!td) return 0;
    let maxDev = 0;
    for (let i = 0; i < td.length; i += 4) {
      const dev = Math.abs((td[i] - 128) / 128);
      if (dev > maxDev) maxDev = dev;
    }
    return Math.min(1, maxDev * 1.4);
  }

  public getPlayheadProgress(): number {
    if (!this.playing || !this.ctx) return 0;
    const now = this.ctx.currentTime;
    const dt = Math.max(0, now - this.lastClockTime);
    this.lastClockTime = now;

    const totalLoopSec = (TOTAL_STEPS / 4) * (60 / Math.max(1, state.bpm));
    this.playheadProgress = (this.playheadProgress + dt / totalLoopSec) % 1;
    return this.playheadProgress;
  }

  private isTrackAudible(track: Track): boolean {
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    return anySolo ? track.solo : !track.muted;
  }

  private registerVoice(voice: ActiveVoice, endTimeSec: number): void {
    this.activeVoices.add(voice);
    const ms = Math.max(50, (endTimeSec - (this.ctx?.currentTime ?? 0)) * 1000 + 80);
    window.setTimeout(() => this.activeVoices.delete(voice), ms);
  }

  public playSynthVoice(
    midi: number,
    time: number,
    durSec: number,
    vel: number,
    dest: AudioNode,
    send: AudioNode | null,
    vol: number,
    patch: SynthPatch
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const freq = midiToFreq(midi);

    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = patch.wave;
    o2.type = patch.wave;
    o1.frequency.setValueAtTime(freq, time);
    o2.frequency.setValueAtTime(freq, time);
    o1.detune.setValueAtTime(-patch.detune, time);
    o2.detune.setValueAtTime(patch.detune, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(patch.cutoff, time);
    filter.Q.setValueAtTime(patch.res, time);

    const env = ctx.createGain();
    const peak = Math.max(0.001, vel * vol * 0.34);
    const att = Math.max(0.005, patch.att);
    const dec = Math.max(0.02, patch.dec);
    const sus = Math.max(0.05, patch.sus) * peak;
    const rel = Math.max(0.04, patch.rel);
    const holdEnd = Math.max(att + dec, durSec);
    const stopTime = time + holdEnd + rel + 0.05;

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peak, time + att);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, sus), time + att + dec);
    env.gain.setValueAtTime(Math.max(0.0001, sus), time + holdEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);

    let lfo: OscillatorNode | null = null;
    if (patch.lfoDepth > 0) {
      lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.type = patch.lfoWave || 'sine';
      lfo.frequency.setValueAtTime(patch.lfoRate, time);
      if (patch.lfoTarget === 'filter') {
        lg.gain.value = (patch.lfoDepth / 100) * patch.cutoff * 0.6;
        lfo.connect(lg);
        lg.connect(filter.frequency);
      } else if (patch.lfoTarget === 'pitch') {
        lg.gain.value = (patch.lfoDepth / 100) * 30;
        lfo.connect(lg);
        lg.connect(o1.detune);
        lg.connect(o2.detune);
      } else {
        lg.gain.value = (patch.lfoDepth / 100) * peak * 0.5;
        lfo.connect(lg);
        lg.connect(env.gain);
      }
      lfo.start(time);
      lfo.stop(stopTime);
    }

    o1.connect(filter);
    o2.connect(filter);
    filter.connect(env);
    env.connect(dest);
    if (send) env.connect(send);

    o1.start(time);
    o2.start(time);
    o1.stop(stopTime);
    o2.stop(stopTime);

    this.registerVoice(
      {
        stopAt: (when: number) => {
          try {
            env.gain.cancelScheduledValues(when);
            env.gain.setTargetAtTime(0.0001, when, 0.015);
            o1.stop(when + 0.08);
            o2.stop(when + 0.08);
            lfo?.stop(when + 0.08);
          } catch {
            // Already stopped
          }
        },
      },
      stopTime
    );
  }

  public playDrumVoice(midi: number, time: number, vel: number, vol: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const gVal = vel * vol;

    if (midi === 36) {
      // Kick
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.1);
      g.gain.setValueAtTime(gVal * 0.95, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.3);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.32);

      if (state.sidechainDepth > 0 && this.sidechainGain) {
        const dip = Math.max(0.14, 1 - (state.sidechainDepth / 100) * 0.82);
        this.sidechainGain.gain.cancelScheduledValues(time);
        this.sidechainGain.gain.setValueAtTime(dip, time);
        this.sidechainGain.gain.exponentialRampToValueAtTime(1.0, time + 0.22);
      }
    } else if (midi === 38) {
      // Snare
      const body = ctx.createOscillator();
      const bg = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(185, time);
      body.frequency.exponentialRampToValueAtTime(105, time + 0.08);
      bg.gain.setValueAtTime(gVal * 0.44, time);
      bg.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
      body.connect(bg);
      bg.connect(this.masterGain);
      body.start(time);
      body.stop(time + 0.14);

      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1350;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(gVal * 0.52, time);
      ng.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(this.masterGain);
      n.start(time);
      n.stop(time + 0.16);
    } else if (midi === 42) {
      // Closed Hi-Hat
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gVal * 0.26, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.044);
      n.connect(hp);
      hp.connect(g);
      g.connect(this.masterGain);
      n.start(time);
      n.stop(time + 0.055);
    } else if (midi === 37) {
      // Rim / Perc
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, time);
      osc.frequency.exponentialRampToValueAtTime(340, time + 0.035);
      g.gain.setValueAtTime(gVal * 0.42, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.06);
    }
  }

  private playMetronomeClick(time: number, accent: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, time);
    g.gain.setValueAtTime(accent ? 0.18 : 0.11, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.04);
  }

  public triggerTrackNote(track: Track, midi: number, time: number, durSec: number, vel: number): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.sidechainGain) return;
    if (track.role === 'rhythm') {
      this.playDrumVoice(midi, time, vel, track.volume);
    } else {
      const dest = track.role === 'harmony' || track.role === 'bass' ? this.sidechainGain : this.masterGain;
      const send = this.laneReverbSends[track.role];
      this.playSynthVoice(midi, time, durSec, vel, dest, send, track.volume, track.synth);
    }
  }

  public auditionNote(role: PitchedRole, midi: number, durSec = 0.65, vel = 0.85): void {
    this.ensureInit();
    if (!this.ctx) return;
    this.triggerTrackNote(state.tracks[role], midi, this.ctx.currentTime, durSec, vel);
  }

  private deterministicJitter(stepIdx: number, noteIdx: number): number {
    const hash = Math.sin(stepIdx * 12.9898 + noteIdx * 78.233) * 43758.5453;
    const frac = hash - Math.floor(hash);
    return (frac - 0.5) * 0.006;
  }

  private scheduleStep(stepIdx: number, time: number): void {
    const tickStart = stepIdx * STEP_TICKS;
    const tickEnd = tickStart + STEP_TICKS;
    const secPerTick = 60 / state.bpm / PPQ;
    const swingOffset =
      stepIdx % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
    const expressive = state.timingMode === 'expressive';

    if (state.metronome && stepIdx % 4 === 0) {
      this.playMetronomeClick(time, stepIdx % 16 === 0);
    }

    const barIdx = Math.floor(stepIdx / 16);
    const chordStrumSec = (state.chords[barIdx]?.strum ?? 0) / 1000;

    (Object.values(state.tracks) as Track[]).forEach((track) => {
      if (!this.isTrackAudible(track)) return;
      const notes = track.notes.filter((n) => n.startTick >= tickStart && n.startTick < tickEnd);
      notes.forEach((n, idx) => {
        let offset = swingOffset;
        if (expressive) {
          if (track.role === 'harmony') offset += idx * chordStrumSec;
          else offset += this.deterministicJitter(stepIdx, idx);
        }
        const durSec = Math.max(0.05, n.durationTicks * secPerTick);
        this.triggerTrackNote(track, n.pitchMidi, time + Math.max(0, offset), durSec, n.velocity);
      });
    });
  }

  private schedulerLoop = (): void => {
    if (!this.ctx || !this.playing) return;
    const stepSec = 60 / state.bpm / 4;
    while (this.nextStepTime < this.ctx.currentTime + 0.1) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      this.nextStepTime += stepSec;
      this.currentStep = (this.currentStep + 1) % TOTAL_STEPS;
    }
  };

  public start(): void {
    this.ensureInit();
    if (!this.ctx || this.playing) return;
    this.syncAllLaneReverbs();
    this.playing = true;
    this.currentStep = 0;
    this.playheadProgress = 0;
    this.nextStepTime = this.ctx.currentTime + 0.04;
    this.lastClockTime = this.nextStepTime;
    this.schedulerId = window.setInterval(this.schedulerLoop, 25);
  }

  public stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    this.playheadProgress = 0;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.activeVoices.forEach((v) => v.stopAt(now));
      this.activeVoices.clear();
      if (this.sidechainGain) {
        this.sidechainGain.gain.cancelScheduledValues(now);
        this.sidechainGain.gain.setTargetAtTime(1.0, now, 0.02);
      }
    }
  }

  public toggle(): boolean {
    if (this.playing) this.stop();
    else this.start();
    return this.playing;
  }
}

export const audioEngine = new AudioEngine();
