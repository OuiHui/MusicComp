import { PPQ, STEP_TICKS } from '../core/constants';
import {
  expandPlaybackBarOrder,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  getDynamicVelocityAtTick,
  getSongTotalTicks,
  getTimeSigBeatTicks,
  tickToBarBeatSub,
} from '../core/meter';
import {
  getAllTracks,
  getLoopRange,
  getPitchedTrackById,
  getTotalBars,
  getTrackArp,
  getTrackKey,
  getTrackMixer,
  saveSnapshot,
  state,
} from '../core/state';
import { moveMidiByScaleSteps, uid } from '../core/theory';
import type { ArpConfig, NoteEvent, Track } from '../core/types';
import {
  buildReverbImpulse,
  createNoiseBuffer,
  encodeWavBytes,
  getDelaySeconds,
  getDrumKit,
  makeDriveCurve,
  synthesizeDrumVoice,
  synthesizeSynthVoice,
  type ActiveVoice,
} from './synthVoices';

interface ChannelStrip {
  input: GainNode;
  drive: WaveShaperNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  pan: StereoPannerNode;
  fader: GainNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  chorusSend: GainNode;
  analyser: AnalyserNode;
  buf: Uint8Array<ArrayBuffer>;
}

function getArpStepTicks(rate: ArpConfig['rate']): number {
  switch (rate) {
    case '1/4':  return PPQ;
    case '1/8':  return PPQ / 2;
    case '1/16': return PPQ / 4;
    case '1/8t': return Math.round(PPQ / 3);
    default:     return PPQ / 2;
  }
}

/** Merge tied notes of identical pitch into a single sustained event for seamless playback */
function isNoteTiedContinuation(note: NoteEvent, track: Track): boolean {
  if (note.isRest || track.role === 'rhythm') return false;
  return track.notes.some(
    (prev) =>
      prev.id !== note.id &&
      !prev.isRest &&
      prev.tied &&
      prev.pitchMidi === note.pitchMidi &&
      Math.abs(prev.startTick + prev.durationTicks - note.startTick) <= 15
  );
}

function getTiedTotalDuration(note: NoteEvent, track: Track): number {
  let end = note.startTick + note.durationTicks;
  let curr = note;
  let guard = 0;
  while (curr.tied && guard < 16) {
    guard++;
    const next = track.notes.find(
      (cand) =>
        cand.id !== curr.id &&
        !cand.isRest &&
        cand.pitchMidi === note.pitchMidi &&
        Math.abs(cand.startTick - end) <= 15
    );
    if (!next) break;
    end = next.startTick + next.durationTicks;
    curr = next;
  }
  return end - note.startTick;
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sidechainGain: GainNode | null = null;
  private masterEqLow: BiquadFilterNode | null = null;
  private masterEqMid: BiquadFilterNode | null = null;
  private masterEqHigh: BiquadFilterNode | null = null;
  private masterComp: DynamicsCompressorNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  private reverbNode: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayTone: BiquadFilterNode | null = null;
  private delayReturn: GainNode | null = null;
  private chorusInput: GainNode | null = null;
  private chorusReturn: GainNode | null = null;

  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private strips = new Map<string, ChannelStrip>();
  private lastNoteMidi = new Map<string, number>();
  private activeVoices = new Set<ActiveVoice>();
  private currentReverbType = state.master.reverbType;

  private playing = false;
  private schedulerId: number | null = null;
  private playOrder: number[] = [0, 1, 2, 3];
  private orderPos = 0;
  private tickInBar = 0;
  private nextEventTime = 0;
  private countInTicksLeft = 0;

  /** Visual playhead tracking in canonical song ticks (0..songTotalTicks) */
  private playheadTick = 0;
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
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }

    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;

    this.noiseBuffer = createNoiseBuffer(ctx);

    this.masterEqLow = ctx.createBiquadFilter();
    this.masterEqLow.type = 'lowshelf';
    this.masterEqLow.frequency.value = 180;

    this.masterEqMid = ctx.createBiquadFilter();
    this.masterEqMid.type = 'peaking';
    this.masterEqMid.frequency.value = 1200;
    this.masterEqMid.Q.value = 1.0;

    this.masterEqHigh = ctx.createBiquadFilter();
    this.masterEqHigh.type = 'highshelf';
    this.masterEqHigh.frequency.value = 4800;

    this.masterComp = ctx.createDynamicsCompressor();
    this.masterComp.knee.value = 14;
    this.masterComp.attack.value = 0.012;
    this.masterComp.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = state.masterVolume;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.08;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.tdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.fdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.sidechainGain = ctx.createGain();
    this.sidechainGain.gain.value = 1.0;

    this.reverbNode = ctx.createConvolver();
    this.currentReverbType = state.master.reverbType;
    this.reverbNode.buffer = buildReverbImpulse(ctx, this.currentReverbType);
    this.reverbReturn = ctx.createGain();
    this.reverbNode.connect(this.reverbReturn);
    this.reverbReturn.connect(this.masterEqLow);

    this.delayNode = ctx.createDelay(4.0);
    this.delayFeedback = ctx.createGain();
    this.delayTone = ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayReturn = ctx.createGain();
    this.delayNode.connect(this.delayTone);
    this.delayTone.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    this.delayTone.connect(this.delayReturn);
    this.delayReturn.connect(this.masterEqLow);

    this.chorusInput = ctx.createGain();
    const chL = ctx.createDelay(0.1);
    const chR = ctx.createDelay(0.1);
    chL.delayTime.value = 0.018;
    chR.delayTime.value = 0.025;
    const chLfo = ctx.createOscillator();
    chLfo.type = 'sine';
    chLfo.frequency.value = 0.85;
    const chLgL = ctx.createGain();
    const chLgR = ctx.createGain();
    chLgL.gain.value = 0.0045;
    chLgR.gain.value = -0.0045;
    chLfo.connect(chLgL);
    chLfo.connect(chLgR);
    chLgL.connect(chL.delayTime);
    chLgR.connect(chR.delayTime);
    chLfo.start();
    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    panL.pan.value = -0.75;
    panR.pan.value = 0.75;
    this.chorusReturn = ctx.createGain();
    this.chorusReturn.gain.value = 0.55;
    this.chorusInput.connect(chL);
    this.chorusInput.connect(chR);
    chL.connect(panL);
    chR.connect(panR);
    panL.connect(this.chorusReturn);
    panR.connect(this.chorusReturn);
    this.chorusReturn.connect(this.masterEqLow);

    this.sidechainGain.connect(this.masterEqLow);
    this.masterEqLow.connect(this.masterEqMid);
    this.masterEqMid.connect(this.masterEqHigh);
    this.masterEqHigh.connect(this.masterComp);
    this.masterComp.connect(this.masterGain);
    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.syncMasterFX();
    this.syncAllChannelStrips();
  }

  private getOrCreateStrip(track: Track): ChannelStrip | null {
    if (!this.ctx || !this.masterEqLow || !this.sidechainGain || !this.reverbNode || !this.delayNode || !this.chorusInput) {
      return null;
    }
    const key = getTrackKey(track);
    let strip = this.strips.get(key);
    if (strip) return strip;

    const ctx = this.ctx;
    const input = ctx.createGain();
    const drive = ctx.createWaveShaper();
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.value = 200;
    const eqMid = ctx.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 1200;
    eqMid.Q.value = 1.0;
    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = 'highshelf';
    eqHigh.frequency.value = 4500;
    const pan = ctx.createStereoPanner();
    const fader = ctx.createGain();
    const reverbSend = ctx.createGain();
    const delaySend = ctx.createGain();
    const chorusSend = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    const buf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    input.connect(drive);
    drive.connect(eqLow);
    eqLow.connect(eqMid);
    eqMid.connect(eqHigh);
    eqHigh.connect(pan);
    pan.connect(fader);

    const dryDest = track.role === 'harmony' || track.role === 'bass' ? this.sidechainGain : this.masterEqLow;
    fader.connect(dryDest);
    fader.connect(analyser);
    fader.connect(reverbSend);
    fader.connect(delaySend);
    fader.connect(chorusSend);
    reverbSend.connect(this.reverbNode);
    delaySend.connect(this.delayNode);
    chorusSend.connect(this.chorusInput);

    strip = { input, drive, eqLow, eqMid, eqHigh, pan, fader, reverbSend, delaySend, chorusSend, analyser, buf };
    this.strips.set(key, strip);
    this.applyStripSettings(track, strip);
    return strip;
  }

  private applyStripSettings(track: Track, strip: ChannelStrip): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const m = getTrackMixer(track);
    strip.drive.curve = makeDriveCurve(m.drive);
    strip.eqLow.gain.setTargetAtTime(m.eqLow, now, 0.02);
    strip.eqMid.gain.setTargetAtTime(m.eqMid, now, 0.02);
    strip.eqHigh.gain.setTargetAtTime(m.eqHigh, now, 0.02);
    strip.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, m.pan)), now, 0.02);
    strip.fader.gain.setTargetAtTime(track.volume, now, 0.015);
    strip.reverbSend.gain.setTargetAtTime((m.reverbSend / 100) * 0.72, now, 0.02);
    strip.delaySend.gain.setTargetAtTime((m.delaySend / 100) * 0.65, now, 0.02);
    strip.chorusSend.gain.setTargetAtTime((m.chorusSend / 100) * 0.55, now, 0.02);
  }

  public syncChannelStrip(trackId: string): void {
    if (!this.ctx) return;
    const track = trackId === 'rhythm' ? state.tracks.rhythm : getPitchedTrackById(trackId);
    const strip = this.getOrCreateStrip(track);
    if (strip) this.applyStripSettings(track, strip);
  }

  public syncAllChannelStrips(): void {
    if (!this.ctx) return;
    getAllTracks(state).forEach((t) => {
      const strip = this.getOrCreateStrip(t);
      if (strip) this.applyStripSettings(t, strip);
    });
  }

  public syncMasterFX(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const m = state.master;
    this.masterEqLow?.gain.setTargetAtTime(m.eqLow, now, 0.02);
    this.masterEqMid?.gain.setTargetAtTime(m.eqMid, now, 0.02);
    this.masterEqHigh?.gain.setTargetAtTime(m.eqHigh, now, 0.02);
    this.masterComp?.threshold.setTargetAtTime(m.compThreshold, now, 0.02);
    this.masterComp?.ratio.setTargetAtTime(Math.max(1, m.compRatio), now, 0.02);
    this.limiter?.threshold.setTargetAtTime(m.limiterCeiling, now, 0.02);
    this.reverbReturn?.gain.setTargetAtTime(m.reverbReturn / 100, now, 0.02);
    this.delayReturn?.gain.setTargetAtTime(m.delayReturn / 100, now, 0.02);
    this.delayFeedback?.gain.setTargetAtTime(Math.min(0.85, m.delayFeedback / 100), now, 0.02);
    this.delayTone?.frequency.setTargetAtTime(Math.max(500, Math.min(12000, m.delayTone)), now, 0.02);
    this.delayNode?.delayTime.setTargetAtTime(getDelaySeconds(m.delayDivision, state.bpm), now, 0.03);

    if (this.reverbNode && this.currentReverbType !== m.reverbType) {
      this.currentReverbType = m.reverbType;
      this.reverbNode.buffer = buildReverbImpulse(this.ctx, m.reverbType);
    }
  }

  public setMasterVolume(vol: number): void {
    state.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(state.masterVolume, this.ctx.currentTime, 0.015);
    }
  }

  public updateLaneReverb(trackId: string, spacePct: number): void {
    const track = trackId === 'rhythm' ? state.tracks.rhythm : getPitchedTrackById(trackId);
    getTrackMixer(track).reverbSend = spacePct;
    this.syncChannelStrip(trackId);
  }

  public syncAllLaneReverbs(): void {
    this.syncAllChannelStrips();
    this.syncMasterFX();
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

  public getChannelPeakLevel(trackKey: string): number {
    const strip = this.strips.get(trackKey);
    if (!strip) return 0;
    strip.analyser.getByteTimeDomainData(strip.buf);
    let maxDev = 0;
    for (let i = 0; i < strip.buf.length; i += 2) {
      const dev = Math.abs((strip.buf[i] - 128) / 128);
      if (dev > maxDev) maxDev = dev;
    }
    return Math.min(1, maxDev * 1.5);
  }

  public getPlayheadTick(): number {
    return this.playheadTick;
  }

  public getPlayheadInfo(): { progress01: number; bar: number; beat: number; sub: number; tick: number } {
    const totalTicks = Math.max(1, getSongTotalTicks(state));
    const bbs = tickToBarBeatSub(this.playheadTick, state);
    return {
      progress01: Math.max(0, Math.min(1, this.playheadTick / totalTicks)),
      bar: bbs.bar,
      beat: bbs.beat,
      sub: bbs.sub,
      tick: this.playheadTick,
    };
  }

  public getPlayheadProgress(): number {
    return this.getPlayheadInfo().progress01;
  }

  private isTrackAudible(track: Track): boolean {
    const anySolo = getAllTracks(state).some((t) => t.solo);
    return anySolo ? track.solo : !track.muted;
  }

  private registerVoice(voice: ActiveVoice, endTimeSec: number): void {
    this.activeVoices.add(voice);
    const ms = Math.max(60, (endTimeSec - (this.ctx?.currentTime ?? 0)) * 1000 + 100);
    window.setTimeout(() => this.activeVoices.delete(voice), ms);
  }

  public triggerTrackNote(track: Track, midi: number, time: number, durSec: number, vel: number): void {
    this.ensureInit();
    if (!this.ctx || !this.noiseBuffer) return;
    const strip = this.getOrCreateStrip(track);
    if (!strip) return;

    if (track.role === 'rhythm') {
      const kit = getDrumKit(state.drumKit);
      synthesizeDrumVoice(
        this.ctx,
        this.noiseBuffer,
        strip.input,
        kit,
        midi,
        time,
        vel,
        1.0,
        (kickWhen) => {
          if (state.sidechainDepth > 0 && this.sidechainGain) {
            const dip = Math.max(0.14, 1 - (state.sidechainDepth / 100) * 0.82);
            this.sidechainGain.gain.cancelScheduledValues(kickWhen);
            this.sidechainGain.gain.setValueAtTime(dip, kickWhen);
            this.sidechainGain.gain.exponentialRampToValueAtTime(1.0, kickWhen + 0.22);
          }
        }
      );
    } else {
      const key = getTrackKey(track);
      const prevMidi = this.lastNoteMidi.get(key) ?? null;
      this.lastNoteMidi.set(key, midi);
      const voice = synthesizeSynthVoice({
        ctx: this.ctx,
        noiseBuffer: this.noiseBuffer,
        midi,
        time,
        durSec,
        vel,
        dest: strip.input,
        vol: 1.0,
        patch: track.synth,
        prevMidi,
      });
      this.registerVoice(voice, time + Math.max(durSec, track.synth.att + track.synth.dec) + track.synth.rel + 0.1);
    }
  }

  public auditionNote(trackId: string, midi: number, durSec = 0.65, vel = 0.85): void {
    this.ensureInit();
    if (!this.ctx) return;
    const track = getPitchedTrackById(trackId);
    this.triggerTrackNote(track, midi, this.ctx.currentTime, durSec, vel);
  }

  public recordLiveNote(trackId: string, midi: number, vel = 0.85): NoteEvent | null {
    if (!this.playing || !state.recording || this.countInTicksLeft > 0) return null;
    const track = getPitchedTrackById(trackId);
    const totalTicks = getSongTotalTicks(state);
    const snap = Math.max(60, state.prSnapTicks);
    const tick = Math.max(0, Math.min(totalTicks - snap, Math.round(this.playheadTick / snap) * snap));
    const existing = track.notes.find((n) => !n.isRest && n.pitchMidi === midi && n.startTick === tick);
    if (existing) return null;
    saveSnapshot();
    const note: NoteEvent = {
      id: uid(),
      pitchMidi: midi,
      startTick: tick,
      durationTicks: Math.min(totalTicks - tick, state.drawDuration),
      velocity: vel,
    };
    track.notes.push(note);
    return note;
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

  private deterministicJitter(tick: number, noteIdx: number): number {
    const hash = Math.sin(tick * 0.13 + noteIdx * 78.233) * 43758.5453;
    return (hash - Math.floor(hash) - 0.5) * 0.006;
  }

  /** Play a pitched note applying articulations, ties, dynamics, and ornaments */
  private scheduleExpressiveNote(
    track: Track,
    n: NoteEvent,
    time: number,
    secPerTick: number,
    barIdx: number,
    triggerFn: (midi: number, t: number, dSec: number, v: number) => void
  ): void {
    if (n.isRest) return;
    if (isNoteTiedContinuation(n, track)) return;

    const totalTicks = track.role === 'rhythm' ? n.durationTicks : getTiedTotalDuration(n, track);
    let durMult = 1.0;
    let vel = n.velocity;

    const dynVel = getDynamicVelocityAtTick(n.startTick, getTrackKey(track), state);
    if (dynVel !== null) {
      vel = Math.max(0.15, Math.min(1.0, dynVel * (0.65 + n.velocity * 0.45)));
    }

    const arts = n.articulations ?? [];
    if (arts.includes('staccato')) durMult = 0.42;
    if (arts.includes('staccatissimo')) durMult = 0.24;
    if (arts.includes('tenuto')) durMult = 0.98;
    if (arts.includes('fermata')) durMult = 1.65;
    if (arts.includes('accent')) vel = Math.min(1.0, vel * 1.22);
    if (arts.includes('marcato')) { vel = Math.min(1.0, vel * 1.32); durMult = Math.min(durMult, 0.72); }

    const baseDurSec = Math.max(0.05, totalTicks * secPerTick * durMult);
    const keyMode = getBarKeyMode(barIdx, state);

    if (track.role !== 'rhythm' && n.ornament) {
      const upper = moveMidiByScaleSteps(n.pitchMidi, 1, keyMode);
      const lower = moveMidiByScaleSteps(n.pitchMidi, -1, keyMode);
      if (n.ornament === 'grace') {
        const gDur = Math.min(0.06, baseDurSec * 0.25);
        triggerFn(lower, Math.max(0, time - gDur * 0.8), gDur, vel * 0.78);
        triggerFn(n.pitchMidi, time, baseDurSec, vel);
        return;
      }
      if (n.ornament === 'mordent') {
        const mDur = Math.min(0.065, baseDurSec * 0.2);
        triggerFn(n.pitchMidi, time, mDur, vel);
        triggerFn(lower, time + mDur, mDur, vel * 0.82);
        triggerFn(n.pitchMidi, time + mDur * 2, Math.max(0.04, baseDurSec - mDur * 2), vel * 0.95);
        return;
      }
      if (n.ornament === 'turn') {
        const q = Math.min(0.09, baseDurSec / 4);
        [upper, n.pitchMidi, lower, n.pitchMidi].forEach((p, idx) => {
          triggerFn(p, time + idx * q, idx === 3 ? Math.max(0.04, baseDurSec - 3 * q) : q * 0.95, vel * (idx === 3 ? 0.95 : 0.82));
        });
        return;
      }
      if (n.ornament === 'trill') {
        const stepSec = 0.068;
        const count = Math.max(2, Math.floor(baseDurSec / stepSec));
        for (let i = 0; i < count; i++) {
          triggerFn(i % 2 === 0 ? n.pitchMidi : upper, time + i * stepSec, stepSec * 0.92, vel * (i === 0 ? 1 : 0.78));
        }
        return;
      }
    }

    triggerFn(n.pitchMidi, time, baseDurSec, vel);
  }

  private scheduleArpeggiated(
    track: Track,
    notes: NoteEvent[],
    baseTime: number,
    secPerTick: number,
    arp: ArpConfig
  ): void {
    if (track.role === 'rhythm' || !notes.length) return;
    const stepTicks = getArpStepTicks(arp.rate);
    const maxDur = Math.max(...notes.map((n) => n.durationTicks));
    const numSteps = Math.max(1, Math.floor(maxDur / stepTicks));
    const gateFrac = Math.max(0.18, Math.min(1, arp.gate / 100));

    const basePitches = [...new Set(notes.filter((n) => !n.isRest).map((n) => n.pitchMidi))].sort((a, b) => a - b);
    const pool: number[] = [];
    const octs = Math.max(1, Math.min(3, arp.octaves));
    for (let o = 0; o < octs; o++) {
      basePitches.forEach((p) => { if (p + o * 12 <= 108) pool.push(p + o * 12); });
    }
    if (!pool.length) return;

    let seq = pool;
    if (arp.mode === 'down') seq = [...pool].reverse();
    else if (arp.mode === 'updown' && pool.length > 1) seq = [...pool, ...pool.slice(1, -1).reverse()];
    const avgVel = notes.reduce((s, n) => s + n.velocity, 0) / notes.length;

    for (let i = 0; i < numSteps; i++) {
      const t = baseTime + i * stepTicks * secPerTick;
      const dSec = Math.max(0.05, stepTicks * gateFrac * secPerTick);
      if (arp.mode === 'chord') {
        pool.forEach((p) => this.triggerTrackNote(track, p, t, dSec, avgVel));
      } else {
        const pitch =
          arp.mode === 'random'
            ? seq[Math.floor((Math.sin(i * 17.13 + notes[0].startTick * 0.03) * 0.5 + 0.5) * seq.length) % seq.length]
            : seq[i % seq.length];
        this.triggerTrackNote(track, pitch, t, dSec, avgVel);
      }
    }
  }

  private scheduleSlice(barIdx: number, localTick: number, sliceTicks: number, time: number): void {
    const barStart = getBarStartTick(barIdx, state);
    const barDur = getBarDurationTicks(barIdx, state);
    const absStart = barStart + localTick;
    const absEnd = absStart + sliceTicks;
    const ts = getBarTimeSig(barIdx, state);
    const beatTicks = getTimeSigBeatTicks(ts);
    const barBpm = getBarTempo(barIdx, state, barDur > 0 ? localTick / barDur : 0);
    const secPerTick = 60 / Math.max(40, barBpm) / PPQ;
    const swingOffset = Math.floor(localTick / STEP_TICKS) % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
    const expressive = state.timingMode === 'expressive';

    if (state.metronome && localTick % beatTicks < sliceTicks) {
      this.playMetronomeClick(time, localTick === 0);
    }

    const chordStrumSec = (state.chords.find((c) => c.bar === barIdx)?.strum ?? 0) / 1000;

    getAllTracks(state).forEach((track) => {
      if (!this.isTrackAudible(track)) return;
      const notes = track.notes.filter((n) => n.startTick >= absStart && n.startTick < absEnd && !n.isRest);
      if (!notes.length) return;

      if (track.role !== 'rhythm') {
        const arp = getTrackArp(track);
        if (arp.mode !== 'off') {
          this.scheduleArpeggiated(track, notes, time + Math.max(0, swingOffset), secPerTick, arp);
          return;
        }
      }

      notes.forEach((n, idx) => {
        const intraTick = n.startTick - absStart;
        let offset = intraTick * secPerTick + swingOffset;
        if (expressive) {
          if (track.role === 'harmony') offset += idx * chordStrumSec;
          else offset += this.deterministicJitter(n.startTick, idx);
        }
        this.scheduleExpressiveNote(track, n, time + Math.max(0, offset), secPerTick, barIdx, (m, t, d, v) => {
          this.triggerTrackNote(track, m, t, d, v);
        });
      });
    });
  }

  private schedulerLoop = (): void => {
    if (!this.ctx || !this.playing) return;
    const SLICE_TICKS = 60; // 32nd-note scheduling resolution for crisp triplets/32nds/meter changes!

    while (this.nextEventTime < this.ctx.currentTime + 0.12) {
      // Handle optional 1-bar recording count-in
      if (this.countInTicksLeft > 0) {
        const firstBar = this.playOrder[0] ?? 0;
        const ts = getBarTimeSig(firstBar, state);
        const beatTicks = getTimeSigBeatTicks(ts);
        const barDur = getBarDurationTicks(firstBar, state);
        const elapsed = barDur - this.countInTicksLeft;
        if (elapsed % beatTicks < SLICE_TICKS) {
          this.playMetronomeClick(this.nextEventTime, elapsed === 0);
        }
        const bpm = getBarTempo(firstBar, state);
        const sliceSec = SLICE_TICKS * (60 / Math.max(40, bpm) / PPQ);
        this.nextEventTime += sliceSec;
        this.countInTicksLeft -= SLICE_TICKS;
        continue;
      }

      if (!this.playOrder.length) {
        const { startBar, endBar } = getLoopRange(state);
        this.playOrder = expandPlaybackBarOrder(state, startBar, endBar);
      }
      const barIdx = this.playOrder[this.orderPos] ?? 0;
      const barDur = getBarDurationTicks(barIdx, state);
      const barBpm = getBarTempo(barIdx, state, barDur > 0 ? this.tickInBar / barDur : 0);
      const secPerTick = 60 / Math.max(40, barBpm) / PPQ;

      this.scheduleSlice(barIdx, this.tickInBar, SLICE_TICKS, this.nextEventTime);

      this.nextEventTime += SLICE_TICKS * secPerTick;
      this.tickInBar += SLICE_TICKS;
      if (this.tickInBar >= barDur) {
        this.tickInBar = 0;
        this.orderPos++;
        if (this.orderPos >= this.playOrder.length) {
          const { startBar, endBar } = getLoopRange(state);
          this.playOrder = expandPlaybackBarOrder(state, startBar, endBar);
          this.orderPos = 0;
        }
      }
    }

    // Update smooth playheadTick for visualizers
    const now = this.ctx.currentTime;
    const dt = Math.max(0, now - this.lastClockTime);
    this.lastClockTime = now;
    if (this.countInTicksLeft <= 0 && this.playOrder.length) {
      const barIdx = this.playOrder[Math.min(this.orderPos, this.playOrder.length - 1)] ?? 0;
      const barStart = getBarStartTick(barIdx, state);
      const barDur = getBarDurationTicks(barIdx, state);
      const bpm = getBarTempo(barIdx, state, barDur > 0 ? this.tickInBar / barDur : 0);
      const targetTick = barStart + Math.min(barDur, this.tickInBar);
      if (Math.abs(targetTick - this.playheadTick) > 240) {
        this.playheadTick = targetTick;
      } else {
        this.playheadTick = Math.min(getSongTotalTicks(state), this.playheadTick + dt * (bpm / 60) * PPQ);
      }
    }
  };

  public start(startAtBar?: number): void {
    this.ensureInit();
    if (!this.ctx || this.playing) return;
    this.syncAllChannelStrips();
    this.syncMasterFX();

    const { startBar, endBar } = getLoopRange(state);
    const targetBar = typeof startAtBar === 'number' ? Math.max(0, Math.min(getTotalBars(state) - 1, startAtBar)) : startBar;
    this.playOrder = expandPlaybackBarOrder(state, targetBar, endBar);
    this.orderPos = 0;
    this.tickInBar = 0;
    this.playheadTick = getBarStartTick(targetBar, state);
    this.countInTicksLeft = state.recording && state.countIn ? getBarDurationTicks(targetBar, state) : 0;

    this.playing = true;
    this.nextEventTime = this.ctx.currentTime + 0.04;
    this.lastClockTime = this.nextEventTime;
    this.schedulerId = window.setInterval(this.schedulerLoop, 20);
  }

  public stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    this.playheadTick = 0;
    this.countInTicksLeft = 0;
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

  /**
   * Offline mixdown render honoring variable time signatures, tempo changes, repeats/voltas,
   * ties, articulations, ornaments, dynamics, hairpins, and all synth FX!
   */
  public async renderSongToWav(): Promise<Uint8Array> {
    const sr = 44100;
    const playOrder = expandPlaybackBarOrder(state, 0, getTotalBars(state) - 1);

    // Precompute exact start seconds for each bar occurrence in playOrder
    const barTimings: Array<{ barIdx: number; startSec: number; secPerTick: number }> = [];
    let cursorSec = 0;
    for (const barIdx of playOrder) {
      const barDur = getBarDurationTicks(barIdx, state);
      const bpm = getBarTempo(barIdx, state);
      const secPerTick = 60 / Math.max(40, bpm) / PPQ;
      barTimings.push({ barIdx, startSec: cursorSec, secPerTick });
      cursorSec += barDur * secPerTick;
    }

    const tailSec = 2.0;
    const totalFrames = Math.ceil((cursorSec + tailSec) * sr);
    const off = new OfflineAudioContext(2, totalFrames, sr);
    const noise = createNoiseBuffer(off);
    const kit = getDrumKit(state.drumKit);

    const eqL = off.createBiquadFilter(); eqL.type = 'lowshelf'; eqL.frequency.value = 180; eqL.gain.value = state.master.eqLow;
    const eqM = off.createBiquadFilter(); eqM.type = 'peaking'; eqM.frequency.value = 1200; eqM.Q.value = 1.0; eqM.gain.value = state.master.eqMid;
    const eqH = off.createBiquadFilter(); eqH.type = 'highshelf'; eqH.frequency.value = 4800; eqH.gain.value = state.master.eqHigh;
    const comp = off.createDynamicsCompressor();
    comp.threshold.value = state.master.compThreshold;
    comp.ratio.value = Math.max(1, state.master.compRatio);
    const masterGain = off.createGain();
    masterGain.gain.value = state.masterVolume;
    const lim = off.createDynamicsCompressor();
    lim.threshold.value = state.master.limiterCeiling;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    eqL.connect(eqM); eqM.connect(eqH); eqH.connect(comp); comp.connect(masterGain); masterGain.connect(lim); lim.connect(off.destination);

    const rev = off.createConvolver();
    rev.buffer = buildReverbImpulse(off, state.master.reverbType);
    const revRet = off.createGain();
    revRet.gain.value = state.master.reverbReturn / 100;
    rev.connect(revRet); revRet.connect(eqL);

    const dly = off.createDelay(4.0);
    dly.delayTime.value = getDelaySeconds(state.master.delayDivision, state.bpm);
    const dlyFb = off.createGain();
    dlyFb.gain.value = Math.min(0.85, state.master.delayFeedback / 100);
    const dlyTone = off.createBiquadFilter();
    dlyTone.type = 'lowpass'; dlyTone.frequency.value = Math.max(500, state.master.delayTone);
    const dlyRet = off.createGain();
    dlyRet.gain.value = state.master.delayReturn / 100;
    dly.connect(dlyTone); dlyTone.connect(dlyFb); dlyFb.connect(dly); dlyTone.connect(dlyRet); dlyRet.connect(eqL);

    const anySolo = getAllTracks(state).some((t) => t.solo);
    const expressive = state.timingMode === 'expressive';

    getAllTracks(state).forEach((track) => {
      const audible = anySolo ? track.solo : !track.muted;
      if (!audible) return;
      const m = getTrackMixer(track);

      const stripIn = off.createGain();
      const ws = off.createWaveShaper(); ws.curve = makeDriveCurve(m.drive);
      const tL = off.createBiquadFilter(); tL.type = 'lowshelf'; tL.frequency.value = 200; tL.gain.value = m.eqLow;
      const tM = off.createBiquadFilter(); tM.type = 'peaking'; tM.frequency.value = 1200; tM.Q.value = 1; tM.gain.value = m.eqMid;
      const tH = off.createBiquadFilter(); tH.type = 'highshelf'; tH.frequency.value = 4500; tH.gain.value = m.eqHigh;
      const pan = off.createStereoPanner(); pan.pan.value = Math.max(-1, Math.min(1, m.pan));
      const fad = off.createGain(); fad.gain.value = track.volume;
      const rs = off.createGain(); rs.gain.value = (m.reverbSend / 100) * 0.72;
      const ds = off.createGain(); ds.gain.value = (m.delaySend / 100) * 0.65;

      stripIn.connect(ws); ws.connect(tL); tL.connect(tM); tM.connect(tH); tH.connect(pan); pan.connect(fad);
      fad.connect(eqL); fad.connect(rs); fad.connect(ds); rs.connect(rev); ds.connect(dly);

      barTimings.forEach(({ barIdx, startSec, secPerTick }) => {
        const bStart = getBarStartTick(barIdx, state);
        const bEnd = bStart + getBarDurationTicks(barIdx, state);
        const barNotes = track.notes.filter((n) => !n.isRest && n.startTick >= bStart && n.startTick < bEnd);
        let prevMidi: number | null = null;
        barNotes.forEach((n, idx) => {
          const local = n.startTick - bStart;
          const stepIdx = Math.floor(local / STEP_TICKS);
          const swingOff = stepIdx % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
          const strumOff = expressive && track.role === 'harmony' ? (idx % 4) * ((state.chords.find((c) => c.bar === barIdx)?.strum ?? 0) / 1000) : 0;
          const t = Math.max(0, startSec + local * secPerTick + swingOff + strumOff);

          this.scheduleExpressiveNote(track, n, t, secPerTick, barIdx, (midi, nt, durSec, vel) => {
            if (track.role === 'rhythm') {
              synthesizeDrumVoice(off, noise, stripIn, kit, midi, nt, vel, 1.0);
            } else {
              synthesizeSynthVoice({ ctx: off, noiseBuffer: noise, midi, time: nt, durSec, vel, dest: stripIn, vol: 1.0, patch: track.synth, prevMidi });
              prevMidi = midi;
            }
          });
        });
      });
    });

    const rendered = await off.startRendering();
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) channels.push(rendered.getChannelData(ch));
    return encodeWavBytes(channels, sr);
  }
}

export const audioEngine = new AudioEngine();
