import { evaluateAutomation, getAutomationLane } from '../core/automation';
import { PPQ, STEP_TICKS } from '../core/constants';
import {
  expandPlaybackBarOrder,
  getBarDurationTicks,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  getSongTotalTicks,
  getTimeSigBeatTicks,
  tickToBarBeatSub,
} from '../core/meter';
import { getPlaybackBarRange } from '../core/selection';
import {
  getAllPitchedTracks,
  getAllTracks,
  getDrumPadConfig,
  getPitchedTrackById,
  getTotalBars,
  getTrackArp,
  getTrackKey,
  getTrackMixer,
  saveSnapshot,
  state,
} from '../core/state';
import { uid } from '../core/theory';
import type { NoteEvent, Track } from '../core/types';
import { buildPingPongDelay, expandArpEvents, scheduleExpressiveNote, type PingPongDelayNodes } from './audioRouting';
import { applyChannelFXSettings, buildChannelFXRack, type ChannelFXNodes } from './fxRack';
import { renderSongToWavOffline } from './offlineRender';
import { sf2Store } from './sf2Store';
import { soundfontStore } from './soundfontStore';
import {
  buildReverbImpulse,
  createNoiseBuffer,
  getDelaySeconds,
  getDrumKit,
  synthesizeDrumVoice,
  synthesizeSynthVoice,
  type ActiveVoice,
} from './synthVoices';

interface ChannelStrip {
  input: GainNode;
  fx: ChannelFXNodes;
  fader: GainNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  chorusSend: GainNode;
  analyser: AnalyserNode;
  buf: Uint8Array<ArrayBuffer>;
  sidechained: boolean;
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

  private reverbPreDelay: DelayNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private delayNodes: PingPongDelayNodes | null = null;
  private chorusInput: GainNode | null = null;
  private chorusReturn: GainNode | null = null;

  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private strips = new Map<string, ChannelStrip>();
  private lastNoteMidi = new Map<string, number>();
  private lastVoiceByTrack = new Map<string, ActiveVoice>();
  private activeVoices = new Set<ActiveVoice>();
  private currentReverbSig = '';

  private playing = false;
  private schedulerId: number | null = null;
  private playOrder: number[] = [0, 1, 2, 3];
  private orderPos = 0;
  private tickInBar = 0;
  private nextEventTime = 0;
  private countInTicksLeft = 0;
  private playheadTick = 0;
  private lastClockTime = 0;
  private tdBuffer: Uint8Array<ArrayBuffer> | null = null;
  private fdBuffer: Uint8Array<ArrayBuffer> | null = null;

  public get isPlaying(): boolean { return this.playing; }
  public get audioContext(): AudioContext | null { return this.ctx; }

  public ensureInit(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;
    this.noiseBuffer = createNoiseBuffer(ctx);

    this.masterEqLow = ctx.createBiquadFilter(); this.masterEqLow.type = 'lowshelf'; this.masterEqLow.frequency.value = 180;
    this.masterEqMid = ctx.createBiquadFilter(); this.masterEqMid.type = 'peaking'; this.masterEqMid.frequency.value = 1200; this.masterEqMid.Q.value = 1.0;
    this.masterEqHigh = ctx.createBiquadFilter(); this.masterEqHigh.type = 'highshelf'; this.masterEqHigh.frequency.value = 4800;

    this.masterComp = ctx.createDynamicsCompressor();
    this.masterComp.knee.value = 14; this.masterComp.attack.value = 0.012; this.masterComp.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = state.masterVolume;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.ratio.value = 20; this.limiter.attack.value = 0.002; this.limiter.release.value = 0.08;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.8;
    this.tdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.fdBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.sidechainGain = ctx.createGain();

    this.reverbPreDelay = ctx.createDelay(0.2);
    this.reverbPreDelay.delayTime.value = (state.master.reverbPreDelay ?? 16) / 1000;
    this.reverbNode = ctx.createConvolver();
    this.currentReverbSig = `${state.master.reverbType}:${state.master.reverbDecay ?? 1.6}:${state.master.reverbDamping ?? 0.85}`;
    this.reverbNode.buffer = buildReverbImpulse(ctx, state.master.reverbType, state.master.reverbDecay, state.master.reverbDamping);
    this.reverbReturn = ctx.createGain();
    this.reverbPreDelay.connect(this.reverbNode);
    this.reverbNode.connect(this.reverbReturn);
    this.reverbReturn.connect(this.masterEqLow);

    this.delayNodes = buildPingPongDelay(ctx, this.masterEqLow);

    this.chorusInput = ctx.createGain();
    const chL = ctx.createDelay(0.1); chL.delayTime.value = 0.018;
    const chR = ctx.createDelay(0.1); chR.delayTime.value = 0.025;
    const chLfo = ctx.createOscillator(); chLfo.type = 'sine'; chLfo.frequency.value = 0.85;
    const chLgL = ctx.createGain(); chLgL.gain.value = 0.0045;
    const chLgR = ctx.createGain(); chLgR.gain.value = -0.0045;
    chLfo.connect(chLgL); chLfo.connect(chLgR); chLgL.connect(chL.delayTime); chLgR.connect(chR.delayTime);
    chLfo.start();
    const panL = ctx.createStereoPanner(); panL.pan.value = -0.75;
    const panR = ctx.createStereoPanner(); panR.pan.value = 0.75;
    this.chorusReturn = ctx.createGain(); this.chorusReturn.gain.value = 0.55;
    this.chorusInput.connect(chL); this.chorusInput.connect(chR);
    chL.connect(panL); chR.connect(panR);
    panL.connect(this.chorusReturn); panR.connect(this.chorusReturn);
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
    this.preloadActiveSoundfonts();
  }

  public preloadInstrumentSoundfont(instrumentId: string | undefined, patchEngine?: string): void {
    if (!instrumentId) return;
    if (sf2Store.resolveBinding(instrumentId, patchEngine)) {
      void sf2Store.preloadInstrument(this.ctx, instrumentId, patchEngine);
      return;
    }
    void soundfontStore.preloadInstrument(this.ctx, instrumentId);
  }

  public preloadActiveSoundfonts(): void {
    void sf2Store.hydrateFromDb().then(() => {
      getAllPitchedTracks(state).forEach((t) => {
        const usedMidis = [...new Set(t.notes.filter((n) => !n.isRest).map((n) => n.pitchMidi))];
        if (sf2Store.resolveBinding(t.instrumentId, t.synth.engine)) {
          void sf2Store.preloadInstrument(this.ctx, t.instrumentId, t.synth.engine, usedMidis.length ? usedMidis : undefined);
        } else if (soundfontStore.shouldUseSoundfont(t.instrumentId, t.synth.engine)) {
          void soundfontStore.preloadInstrument(this.ctx, t.instrumentId, usedMidis.length ? usedMidis : undefined);
        }
      });
    });
  }

  private getOrCreateStrip(track: Track): ChannelStrip | null {
    if (!this.ctx || !this.masterEqLow || !this.sidechainGain || !this.reverbPreDelay || !this.delayNodes || !this.chorusInput) return null;
    const key = getTrackKey(track);
    let strip = this.strips.get(key);
    if (strip) return strip;

    const ctx = this.ctx;
    const fx = buildChannelFXRack(ctx);
    const fader = ctx.createGain();
    const reverbSend = ctx.createGain();
    const delaySend = ctx.createGain();
    const chorusSend = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    const buf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    fx.output.connect(fader);
    const sidechained = getTrackMixer(track).sidechainEnabled ?? (track.role === 'harmony' || track.role === 'bass');
    fader.connect(sidechained ? this.sidechainGain : this.masterEqLow);
    fader.connect(analyser);
    fader.connect(reverbSend);
    fader.connect(delaySend);
    fader.connect(chorusSend);
    reverbSend.connect(this.reverbPreDelay);
    delaySend.connect(this.delayNodes.delayNode);
    chorusSend.connect(this.chorusInput);

    strip = { input: fx.input, fx, fader, reverbSend, delaySend, chorusSend, analyser, buf, sidechained };
    this.strips.set(key, strip);
    this.applyStripSettings(track, strip);
    return strip;
  }

  private applyStripSettings(track: Track, strip: ChannelStrip): void {
    if (!this.ctx || !this.sidechainGain || !this.masterEqLow) return;
    const now = this.ctx.currentTime;
    const m = getTrackMixer(track);
    applyChannelFXSettings(strip.fx, m, now, false);
    strip.fader.gain.setTargetAtTime(track.volume, now, 0.015);
    strip.reverbSend.gain.setTargetAtTime((m.reverbSend / 100) * 0.72, now, 0.02);
    strip.delaySend.gain.setTargetAtTime((m.delaySend / 100) * 0.65, now, 0.02);
    strip.chorusSend.gain.setTargetAtTime((m.chorusSend / 100) * 0.55, now, 0.02);

    const wantSc = m.sidechainEnabled ?? (track.role === 'harmony' || track.role === 'bass');
    if (wantSc !== strip.sidechained) {
      try { strip.fader.disconnect(strip.sidechained ? this.sidechainGain : this.masterEqLow); } catch { /* ignore */ }
      strip.fader.connect(wantSc ? this.sidechainGain : this.masterEqLow);
      strip.sidechained = wantSc;
    }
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
    this.reverbPreDelay?.delayTime.setTargetAtTime(Math.max(0, Math.min(0.15, (m.reverbPreDelay ?? 16) / 1000)), now, 0.02);
    this.reverbReturn?.gain.setTargetAtTime(m.reverbReturn / 100, now, 0.02);

    if (this.delayNodes) {
      const fb = Math.min(0.85, m.delayFeedback / 100);
      const pingPong = m.delayPingPong ?? true;
      const dSec = getDelaySeconds(m.delayDivision, state.bpm);
      this.delayNodes.delayReturn.gain.setTargetAtTime(m.delayReturn / 100, now, 0.02);
      this.delayNodes.delayFeedback.gain.setTargetAtTime(pingPong ? 0 : fb, now, 0.02);
      this.delayNodes.delayFeedbackR.gain.setTargetAtTime(0, now, 0.02);
      this.delayNodes.delayCrossLR.gain.setTargetAtTime(pingPong ? fb * 0.92 : 0.35, now, 0.02);
      this.delayNodes.delayCrossRL.gain.setTargetAtTime(pingPong ? fb * 0.92 : 0, now, 0.02);
      this.delayNodes.delayTone.frequency.setTargetAtTime(Math.max(500, Math.min(12000, m.delayTone)), now, 0.02);
      this.delayNodes.delayNode.delayTime.setTargetAtTime(dSec, now, 0.03);
      this.delayNodes.delayNodeR.delayTime.setTargetAtTime(pingPong ? dSec : dSec * 0.5, now, 0.03);
    }

    const revSig = `${m.reverbType}:${m.reverbDecay ?? 1.6}:${m.reverbDamping ?? 0.85}`;
    if (this.reverbNode && this.currentReverbSig !== revSig) {
      this.currentReverbSig = revSig;
      this.reverbNode.buffer = buildReverbImpulse(this.ctx, m.reverbType, m.reverbDecay, m.reverbDamping);
    }
  }

  public setMasterVolume(vol: number): void {
    state.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) this.masterGain.gain.setTargetAtTime(state.masterVolume, this.ctx.currentTime, 0.015);
  }

  public updateLaneReverb(trackId: string, spacePct: number): void {
    const track = trackId === 'rhythm' ? state.tracks.rhythm : getPitchedTrackById(trackId);
    getTrackMixer(track).reverbSend = spacePct;
    this.syncChannelStrip(trackId);
  }

  public syncAllLaneReverbs(): void {
    this.syncAllChannelStrips();
    this.syncMasterFX();
    this.preloadActiveSoundfonts();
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
    for (let i = 0; i < td.length; i += 4) maxDev = Math.max(maxDev, Math.abs((td[i] - 128) / 128));
    return Math.min(1, maxDev * 1.4);
  }

  public getChannelPeakLevel(trackKey: string): number {
    const strip = this.strips.get(trackKey);
    if (!strip) return 0;
    strip.analyser.getByteTimeDomainData(strip.buf);
    let maxDev = 0;
    for (let i = 0; i < strip.buf.length; i += 2) maxDev = Math.max(maxDev, Math.abs((strip.buf[i] - 128) / 128));
    return Math.min(1, maxDev * 1.5);
  }

  public getPlayheadTick(): number { return this.playheadTick; }

  public getPlayheadInfo(): { progress01: number; bar: number; beat: number; sub: number; tick: number } {
    const totalTicks = Math.max(1, getSongTotalTicks(state));
    const bbs = tickToBarBeatSub(this.playheadTick, state);
    return { progress01: Math.max(0, Math.min(1, this.playheadTick / totalTicks)), bar: bbs.bar, beat: bbs.beat, sub: bbs.sub, tick: this.playheadTick };
  }

  public getPlayheadProgress(): number { return this.getPlayheadInfo().progress01; }

  private isTrackAudible(track: Track): boolean {
    const anySolo = getAllTracks(state).some((t) => t.solo);
    return anySolo ? track.solo : !track.muted;
  }

  private registerVoice(voice: ActiveVoice, endTimeSec: number): void {
    this.activeVoices.add(voice);
    window.setTimeout(() => this.activeVoices.delete(voice), Math.max(60, (endTimeSec - (this.ctx?.currentTime ?? 0)) * 1000 + 100));
  }

  public triggerTrackNote(track: Track, midi: number, time: number, durSec: number, vel: number): void {
    this.ensureInit();
    if (!this.ctx || !this.noiseBuffer) return;
    const strip = this.getOrCreateStrip(track);
    if (!strip) return;

    if (track.role === 'rhythm') {
      synthesizeDrumVoice(
        this.ctx, this.noiseBuffer, strip.input, getDrumKit(state.drumKit), midi, time, vel, 1.0,
        (kickWhen) => {
          if (state.sidechainDepth > 0 && this.sidechainGain) {
            const dip = Math.max(0.14, 1 - (state.sidechainDepth / 100) * 0.82);
            const relSec = Math.max(0.05, Math.min(0.6, state.master.sidechainRelease ?? 0.22));
            this.sidechainGain.gain.cancelScheduledValues(kickWhen);
            this.sidechainGain.gain.setValueAtTime(dip, kickWhen);
            this.sidechainGain.gain.exponentialRampToValueAtTime(1.0, kickWhen + relSec);
          }
        },
        getDrumPadConfig(midi, state)
      );
    } else {
      const key = getTrackKey(track);
      const autoCut = evaluateAutomation(getAutomationLane(state, key, 'cutoff'), this.playheadTick);
      const patch = autoCut !== null ? { ...track.synth, cutoff: autoCut } : track.synth;
      const prevMidi = this.lastNoteMidi.get(key) ?? null;
      this.lastNoteMidi.set(key, midi);
      if (track.synth.voiceMode === 'mono' || track.synth.voiceMode === 'legato') {
        const prevVoice = this.lastVoiceByTrack.get(key);
        if (prevVoice) { prevVoice.stopAt(time); this.activeVoices.delete(prevVoice); }
      }
      const voice = synthesizeSynthVoice({ ctx: this.ctx, noiseBuffer: this.noiseBuffer, midi, time, durSec, vel, dest: strip.input, vol: 1.0, patch, instrumentId: track.instrumentId, prevMidi, bpm: state.bpm });
      this.lastVoiceByTrack.set(key, voice);
      this.registerVoice(voice, time + Math.max(durSec, track.synth.att + track.synth.dec) + track.synth.rel + 0.1);
    }
  }

  public auditionNote(trackId: string, midi: number, durSec = 0.65, vel = 0.85): void {
    this.ensureInit();
    if (!this.ctx) return;
    this.triggerTrackNote(getPitchedTrackById(trackId), midi, this.ctx.currentTime, durSec, vel);
  }

  public recordLiveNote(trackId: string, midi: number, vel = 0.85): NoteEvent | null {
    if (!this.playing || !state.recording || this.countInTicksLeft > 0) return null;
    const track = getPitchedTrackById(trackId);
    const totalTicks = getSongTotalTicks(state);
    const snap = Math.max(60, state.prSnapTicks);
    const tick = Math.max(0, Math.min(totalTicks - snap, Math.round(this.playheadTick / snap) * snap));
    if (track.notes.some((n) => !n.isRest && n.pitchMidi === midi && n.startTick === tick)) return null;
    saveSnapshot();
    const note: NoteEvent = { id: uid(), pitchMidi: midi, startTick: tick, durationTicks: Math.min(totalTicks - tick, state.drawDuration), velocity: vel };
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
    osc.connect(g); g.connect(this.masterGain);
    osc.start(time); osc.stop(time + 0.04);
  }

  private applyLiveAutomations(absTick: number, time: number): void {
    if (!this.ctx) return;
    getAllTracks(state).forEach((track) => {
      const key = getTrackKey(track);
      const strip = this.strips.get(key);
      if (!strip) return;
      const vAuto = evaluateAutomation(getAutomationLane(state, key, 'volume'), absTick);
      if (vAuto !== null) strip.fader.gain.setTargetAtTime(vAuto, time, 0.02);
      const pAuto = evaluateAutomation(getAutomationLane(state, key, 'pan'), absTick);
      if (pAuto !== null) strip.fx.pan.pan.setTargetAtTime(pAuto, time, 0.02);
      const rAuto = evaluateAutomation(getAutomationLane(state, key, 'reverbSend'), absTick);
      if (rAuto !== null) strip.reverbSend.gain.setTargetAtTime((rAuto / 100) * 0.72, time, 0.02);
      const dAuto = evaluateAutomation(getAutomationLane(state, key, 'delaySend'), absTick);
      if (dAuto !== null) strip.delaySend.gain.setTargetAtTime((dAuto / 100) * 0.65, time, 0.02);
    });
  }

  private scheduleSlice(barIdx: number, localTick: number, sliceTicks: number, time: number): void {
    const barStart = getBarStartTick(barIdx, state);
    const barDur = getBarDurationTicks(barIdx, state);
    const absStart = barStart + localTick;
    const absEnd = absStart + sliceTicks;
    this.applyLiveAutomations(absStart, time);
    const beatTicks = getTimeSigBeatTicks(getBarTimeSig(barIdx, state));
    const secPerTick = 60 / Math.max(40, getBarTempo(barIdx, state, barDur > 0 ? localTick / barDur : 0)) / PPQ;
    const swingOffset = Math.floor(localTick / STEP_TICKS) % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
    const expressive = state.timingMode === 'expressive';

    if (state.metronome && localTick % beatTicks < sliceTicks) this.playMetronomeClick(time, localTick === 0);
    const chordStrumSec = (state.chords.find((c) => c.bar === barIdx)?.strum ?? 0) / 1000;

    getAllTracks(state).forEach((track) => {
      if (!this.isTrackAudible(track)) return;
      const notes = track.notes.filter((n) => n.startTick >= absStart && n.startTick < absEnd && !n.isRest);
      if (!notes.length) return;

      if (track.role !== 'rhythm') {
        const arp = getTrackArp(track);
        if (arp.mode !== 'off') {
          expandArpEvents(notes, arp, time + Math.max(0, swingOffset), secPerTick, notes[0].startTick).forEach((ev) => {
            this.triggerTrackNote(track, ev.midi, ev.time, ev.durSec, ev.vel);
          });
          return;
        }
      }

      notes.forEach((n, idx) => {
        const hash = Math.sin(n.startTick * 0.13 + idx * 78.233) * 43758.5453;
        const jitter = (hash - Math.floor(hash) - 0.5) * 0.006;
        let offset = (n.startTick - absStart) * secPerTick + swingOffset;
        if (expressive) offset += track.role === 'harmony' ? idx * chordStrumSec : jitter;
        scheduleExpressiveNote(track, n, time + Math.max(0, offset), secPerTick, barIdx, (m, t, d, v) => {
          this.triggerTrackNote(track, m, t, d, v);
        });
      });
    });
  }

  private schedulerLoop = (): void => {
    if (!this.ctx || !this.playing) return;
    const SLICE_TICKS = 60;

    while (this.nextEventTime < this.ctx.currentTime + 0.12) {
      if (this.countInTicksLeft > 0) {
        const firstBar = this.playOrder[0] ?? 0;
        const beatTicks = getTimeSigBeatTicks(getBarTimeSig(firstBar, state));
        const elapsed = getBarDurationTicks(firstBar, state) - this.countInTicksLeft;
        if (elapsed % beatTicks < SLICE_TICKS) this.playMetronomeClick(this.nextEventTime, elapsed === 0);
        this.nextEventTime += SLICE_TICKS * (60 / Math.max(40, getBarTempo(firstBar, state)) / PPQ);
        this.countInTicksLeft -= SLICE_TICKS;
        continue;
      }

      if (!this.playOrder.length) {
        const total = getTotalBars(state);
        const { startBar, endBar } = getPlaybackBarRange({ startBar: 0, endBar: Math.max(0, total - 1) }, total);
        this.playOrder = expandPlaybackBarOrder(state, startBar, endBar);
      }
      const barIdx = this.playOrder[this.orderPos] ?? 0;
      const barDur = getBarDurationTicks(barIdx, state);
      const secPerTick = 60 / Math.max(40, getBarTempo(barIdx, state, barDur > 0 ? this.tickInBar / barDur : 0)) / PPQ;

      this.scheduleSlice(barIdx, this.tickInBar, SLICE_TICKS, this.nextEventTime);
      this.nextEventTime += SLICE_TICKS * secPerTick;
      this.tickInBar += SLICE_TICKS;
      if (this.tickInBar >= barDur) {
        this.tickInBar = 0;
        this.orderPos++;
        if (this.orderPos >= this.playOrder.length) {
          const total = getTotalBars(state);
          const { startBar, endBar } = getPlaybackBarRange({ startBar: 0, endBar: Math.max(0, total - 1) }, total);
          this.playOrder = expandPlaybackBarOrder(state, startBar, endBar);
          this.orderPos = 0;
        }
      }
    }

    const now = this.ctx.currentTime;
    const dt = Math.max(0, now - this.lastClockTime);
    this.lastClockTime = now;
    if (this.countInTicksLeft <= 0 && this.playOrder.length) {
      const barIdx = this.playOrder[Math.min(this.orderPos, this.playOrder.length - 1)] ?? 0;
      const barStart = getBarStartTick(barIdx, state);
      const barDur = getBarDurationTicks(barIdx, state);
      const bpm = getBarTempo(barIdx, state, barDur > 0 ? this.tickInBar / barDur : 0);
      const targetTick = barStart + Math.min(barDur, this.tickInBar);
      this.playheadTick = Math.abs(targetTick - this.playheadTick) > 240
        ? targetTick
        : Math.min(getSongTotalTicks(state), this.playheadTick + dt * (bpm / 60) * PPQ);
    }
  };

  public syncPlaybackRange(): void {
    if (!this.playing) return;
    const total = getTotalBars(state);
    const { startBar, endBar } = getPlaybackBarRange({ startBar: 0, endBar: Math.max(0, total - 1) }, total);
    const nextOrder = expandPlaybackBarOrder(state, startBar, endBar);
    const curBar = this.playOrder[Math.min(this.orderPos, Math.max(0, this.playOrder.length - 1))];
    const curPosInNext = curBar !== undefined ? nextOrder.indexOf(curBar) : -1;
    this.playOrder = nextOrder;
    if (curPosInNext >= 0) {
      this.orderPos = curPosInNext;
    } else {
      this.orderPos = 0;
      this.tickInBar = 0;
      this.playheadTick = getBarStartTick(nextOrder[0] ?? startBar, state);
    }
  }

  public start(startAtBar?: number): void {
    this.ensureInit();
    if (!this.ctx || this.playing) return;
    this.syncAllChannelStrips();
    this.syncMasterFX();
    this.preloadActiveSoundfonts();

    const total = getTotalBars(state);
    const { startBar, endBar } = getPlaybackBarRange({ startBar: 0, endBar: Math.max(0, total - 1) }, total);
    const targetBar = typeof startAtBar === 'number' ? Math.max(0, Math.min(total - 1, startAtBar)) : startBar;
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
    if (this.schedulerId !== null) { window.clearInterval(this.schedulerId); this.schedulerId = null; }
    this.playheadTick = 0;
    this.countInTicksLeft = 0;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.activeVoices.forEach((v) => v.stopAt(now));
      this.activeVoices.clear();
      this.lastVoiceByTrack.clear();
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

  public renderSongToWav(onlyTrackKey?: string): Promise<Uint8Array> {
    return renderSongToWavOffline(onlyTrackKey);
  }
}

export const audioEngine = new AudioEngine();
