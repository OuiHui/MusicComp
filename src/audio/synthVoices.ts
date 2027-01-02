import { midiToFreq } from '../core/theory';
import type { DelayDivision, LfoWaveType, ModRoute, NoiseColor, ReverbType, SynthPatch } from '../core/types';
import { buildAcousticVoice, buildRealisticPluckBuffer, isAcousticModelActive } from './acousticModels';
import { getDrumKit, synthesizeDrumVoice } from './drumVoices';
import { makeDriveCurveByMode } from './fxRack';
import { samplerStore } from './samplerStore';
import { playSf2Voice } from './sf2Store';
import { playSoundfontVoice, soundfontStore } from './soundfontStore';
import { encodeWavBytes } from './wavEncode';
import {
  DEFAULT_FM4_OPS,
  VOWEL_FORMANTS_3,
  createColoredNoiseBuffer,
  createSampleHoldBuffer,
  getLfoRateHz,
  getMorphedFormants,
  getPeriodicWavetables,
  makeWavefoldCurve,
} from './wavetables';

export { encodeWavBytes, getDrumKit, synthesizeDrumVoice };

export interface ActiveVoice {
  stopAt: (when: number) => void;
}

const HARMONIC_RATIOS = [1, 2, 3, 4, 6, 8];

export function getDelaySeconds(division: DelayDivision, bpm: number): number {
  const beatSec = 60 / Math.max(40, Math.min(240, bpm));
  switch (division) {
    case '1/8':  return beatSec * 0.5;
    case '1/4':  return beatSec;
    case '1/4d': return beatSec * 1.5;
    default:     return beatSec * 0.75;
  }
}

export function createNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  return createColoredNoiseBuffer(ctx, 'white');
}

export function buildReverbImpulse(
  ctx: BaseAudioContext,
  type: ReverbType,
  customDecaySec?: number,
  customDamping?: number
): AudioBuffer {
  const params: Record<ReverbType, { sec: number; decay: number; brightness: number }> = {
    room:      { sec: 0.48, decay: 3.4, brightness: 0.7 },
    hall:      { sec: 1.55, decay: 2.7, brightness: 0.85 },
    cathedral: { sec: 3.1,  decay: 2.1, brightness: 0.78 },
    plate:     { sec: 1.15, decay: 2.5, brightness: 1.0 },
  };
  const cfg = params[type] ?? params.hall;
  const sec = customDecaySec !== undefined ? Math.max(0.25, Math.min(5.0, customDecaySec)) : cfg.sec;
  const brightness = customDamping !== undefined ? Math.max(0.12, Math.min(1.0, customDamping)) : cfg.brightness;
  const irLen = Math.floor(ctx.sampleRate * sec);
  const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = irBuf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < irLen; i++) {
      const white = Math.random() * 2 - 1;
      lp = lp + (white - lp) * brightness;
      data[i] = lp * Math.pow(1 - i / irLen, cfg.decay);
    }
  }
  return irBuf;
}

function buildKarplusPluckBuffer(ctx: BaseAudioContext, freq: number, durSec: number, damping01: number, vel01 = 0.85): AudioBuffer {
  return buildRealisticPluckBuffer(ctx, {
    freq,
    durSec,
    damping01,
    vel01,
  });
}

function createLfoSource(
  ctx: BaseAudioContext,
  wave: LfoWaveType,
  rateHz: number,
  time: number,
  stopTime: number,
  stoppable: Array<{ stop: (t: number) => void }>
): AudioNode {
  if (wave === 'sh') {
    const src = ctx.createBufferSource();
    src.buffer = createSampleHoldBuffer(ctx, rateHz);
    src.loop = true;
    src.start(time);
    src.stop(stopTime);
    stoppable.push(src);
    return src;
  }
  const osc = ctx.createOscillator();
  osc.type = wave;
  osc.frequency.setValueAtTime(Math.max(0.05, rateHz), time);
  osc.start(time);
  osc.stop(stopTime);
  stoppable.push(osc);
  return osc;
}

const coloredNoiseCache = new WeakMap<BaseAudioContext, Map<NoiseColor, AudioBuffer>>();
function getNoiseBuffer(ctx: BaseAudioContext, color: NoiseColor, fallback: AudioBuffer | null): AudioBuffer | null {
  if (color === 'white' && fallback) return fallback;
  let map = coloredNoiseCache.get(ctx);
  if (!map) { map = new Map(); coloredNoiseCache.set(ctx, map); }
  let buf = map.get(color);
  if (!buf) {
    buf = createColoredNoiseBuffer(ctx, color);
    map.set(color, buf);
  }
  return buf;
}

export interface SynthVoiceOptions {
  ctx: BaseAudioContext;
  noiseBuffer: AudioBuffer | null;
  midi: number;
  time: number;
  durSec: number;
  vel: number;
  dest: AudioNode;
  vol: number;
  patch: SynthPatch;
  instrumentId?: string;
  prevMidi?: number | null;
  bpm?: number;
}

/** Multi-engine Web Audio synthesizer (Analog, Wavetable, FM4, FM, Additive, Pluck, Formant, Pad, Sampler) + Acoustic Models. */
export function synthesizeSynthVoice(opts: SynthVoiceOptions): ActiveVoice {
  const { ctx, noiseBuffer, midi, time, durSec, vel, dest, vol, patch, instrumentId, prevMidi, bpm = 108 } = opts;
  const engine = patch.engine ?? 'analog';

  // Prefer local .sf2 bank or per-instrument .sf2 override first (e.g. Nice Steinway for Grand Piano)
  if (instrumentId) {
    const sf2Voice = playSf2Voice({
      ctx,
      instrumentId,
      patchEngine: engine,
      midi,
      time,
      durSec,
      vel,
      dest,
      vol,
      patch,
    });
    if (sf2Voice) return sf2Voice;
  }

  // Prefer real sampled SoundFont audio (MusyngKite / FluidR3_GM) when enabled and no custom engine override is set
  if (soundfontStore.shouldUseSoundfont(instrumentId, engine)) {
    const sfVoice = playSoundfontVoice({
      ctx,
      instrumentId: instrumentId!,
      midi,
      time,
      durSec,
      vel,
      dest,
      vol,
      patch,
    });
    if (sfVoice) return sfVoice;
  }

  const freq = midiToFreq(midi);
  const glide = patch.glide ?? 0;
  const startFreq = glide > 0.005 && prevMidi != null && prevMidi !== midi ? midiToFreq(prevMidi) : freq;

  const velSens = (patch.velSens ?? 85) / 100;
  const velFactor = 1 - velSens + velSens * Math.max(0.05, Math.min(1, vel));
  const peak = Math.max(0.001, velFactor * vol * 0.34);
  const keyTrack = Math.max(-1, Math.min(1, (midi - 60) / 36));

  const att = Math.max(0.005, patch.att);
  const dec = Math.max(0.02, patch.dec);
  const sus = Math.max(0.01, patch.sus) * peak;
  const rel = Math.max(0.04, patch.rel);
  const holdEnd = Math.max(att + dec, durSec);
  const stopTime = time + holdEnd + rel + 0.08;

  const sourceBus = ctx.createGain();
  const voicePan = ctx.createStereoPanner();

  const filter = ctx.createBiquadFilter();
  filter.type = patch.filterType ?? 'lowpass';
  const baseCutoff = Math.max(60, Math.min(18000, patch.cutoff));
  filter.Q.setValueAtTime(Math.max(0.4, Math.min(18, patch.res)), time);

  const filter2 = patch.filterSlope === 24 ? ctx.createBiquadFilter() : null;
  if (filter2) {
    filter2.type = filter.type;
    filter2.Q.setValueAtTime(Math.max(0.4, Math.min(12, patch.res * 0.65)), time);
  }

  const routes: ModRoute[] = (patch.modMatrix ?? []).filter((r) => Math.abs(r.amount) > 0.5);
  let cutoffStaticMult = 1;
  let wtPosStaticOff = 0;
  let fmStaticMult = 1;
  let vowelStaticOff = 0;
  let panStaticOff = 0;
  routes.forEach((r) => {
    const srcVal = r.source === 'velocity' ? velFactor : r.source === 'keytrack' ? keyTrack : null;
    if (srcVal === null) return;
    const amt = r.amount / 100;
    if (r.target === 'cutoff') cutoffStaticMult *= Math.pow(2, srcVal * amt * 2.5);
    if (r.target === 'wtPos') wtPosStaticOff += srcVal * amt * 0.5;
    if (r.target === 'fmDepth') fmStaticMult *= Math.max(0.1, 1 + srcVal * amt * 1.4);
    if (r.target === 'vowel') vowelStaticOff += srcVal * amt * 0.5;
    if (r.target === 'pan') panStaticOff += srcVal * amt;
  });
  if (Math.abs(panStaticOff) > 0.01) voicePan.pan.setValueAtTime(Math.max(-1, Math.min(1, panStaticOff)), time);

  const effCutoff = Math.max(60, Math.min(18000, baseCutoff * cutoffStaticMult));
  filter.frequency.setValueAtTime(effCutoff, time);
  filter2?.frequency.setValueAtTime(effCutoff, time);

  const fEnvAmt = patch.filterEnvAmt ?? 0;
  const fDec = Math.max(0.03, patch.filterEnvDec ?? dec);
  const fEnvCutoff = (fNode: BiquadFilterNode) => {
    if (Math.abs(fEnvAmt) > 0.02 && (fNode.type === 'lowpass' || fNode.type === 'bandpass' || fNode.type === 'highpass')) {
      const targetMult = fEnvAmt >= 0 ? 1 + fEnvAmt : 1 / (1 + Math.abs(fEnvAmt));
      fNode.frequency.setValueAtTime(Math.max(70, Math.min(18000, effCutoff * targetMult)), time);
      fNode.frequency.exponentialRampToValueAtTime(effCutoff, time + att + fDec);
    }
  };
  fEnvCutoff(filter);
  if (filter2) fEnvCutoff(filter2);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, time + att);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, sus), time + att + dec);
  env.gain.setValueAtTime(Math.max(0.0001, sus), time + holdEnd);
  env.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);

  const stoppable: Array<{ stop: (t: number) => void }> = [];
  const freqTargets: OscillatorNode[] = [];
  const wtFrameGains: GainNode[] = [];
  const pwmDelays: DelayNode[] = [];
  const fmModGains: GainNode[] = [];
  const formantFilters: BiquadFilterNode[] = [];

  const applyPitchEnvelope = (osc: OscillatorNode, targetFreq: number) => {
    const pEnv = patch.pitchEnvAmt ?? 0;
    if (pEnv !== 0) {
      const startP = targetFreq * Math.pow(2, pEnv / 12);
      osc.frequency.setValueAtTime(Math.max(20, Math.min(18000, startP)), time);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, Math.min(18000, targetFreq)), time + Math.max(0.01, patch.pitchEnvDec ?? 0.045));
    } else if (glide > 0.005 && startFreq !== freq) {
      osc.frequency.setValueAtTime(Math.max(20, startFreq * (targetFreq / freq)), time);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, targetFreq), time + glide);
    } else {
      osc.frequency.setValueAtTime(Math.max(20, targetFreq), time);
    }
  };

  let vibratoDelaySec = 0;
  let vibratoFadeSec = 0.22;
  let acousticHandlesNoise = false;

  const acoustic = isAcousticModelActive(instrumentId, engine)
    ? buildAcousticVoice({
        ctx,
        noiseBuffer,
        instrumentId: instrumentId!,
        patch,
        midi,
        freq,
        time,
        durSec,
        holdEnd,
        stopTime,
        att,
        rel,
        velFactor,
        applyPitchEnvelope,
      })
    : null;

  if (acoustic?.handled && acoustic.output) {
    stoppable.push(...acoustic.stoppable);
    freqTargets.push(...acoustic.freqTargets);
    formantFilters.push(...acoustic.formantFilters);
    vibratoDelaySec = acoustic.vibratoDelaySec ?? 0;
    vibratoFadeSec = acoustic.vibratoFadeSec ?? 0.24;
    acousticHandlesNoise = Boolean(acoustic.handlesNoise);

    if (acoustic.gainTrim && Math.abs(acoustic.gainTrim - 1) > 0.01) {
      sourceBus.gain.setValueAtTime(acoustic.gainTrim, time);
    }
    acoustic.output.connect(sourceBus);

    // Expressive velocity-driven filter bloom (used by brass instruments)
    if (acoustic.customFilterBloom) {
      const { startHz, peakHz, sustainHz, attackSec, decaySec } = acoustic.customFilterBloom;
      const applyBloom = (fNode: BiquadFilterNode) => {
        fNode.frequency.cancelScheduledValues(time);
        fNode.frequency.setValueAtTime(Math.max(70, Math.min(18000, startHz)), time);
        fNode.frequency.exponentialRampToValueAtTime(Math.max(70, Math.min(18000, peakHz)), time + Math.max(0.01, attackSec));
        fNode.frequency.exponentialRampToValueAtTime(Math.max(70, Math.min(18000, sustainHz)), time + Math.max(0.01, attackSec) + Math.max(0.04, decaySec));
      };
      applyBloom(filter);
      if (filter2) applyBloom(filter2);
    }

    // Dual-stage piano decay (fast hammer drop into long warm string sustain)
    if (acoustic.pianoDecay) {
      const { fastDecaySec, midLevel, slowDecaySec } = acoustic.pianoDecay;
      env.gain.cancelScheduledValues(time);
      env.gain.setValueAtTime(0.0001, time);
      env.gain.linearRampToValueAtTime(peak, time + att);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * midLevel), time + att + fastDecaySec);
      const tailEnd = Math.max(holdEnd, att + fastDecaySec + 0.08);
      const tailFrac = Math.min(1, (tailEnd - (att + fastDecaySec)) / Math.max(0.1, slowDecaySec));
      const endLevel = Math.max(0.0001, peak * midLevel * Math.pow(0.08, tailFrac));
      env.gain.exponentialRampToValueAtTime(endLevel, time + tailEnd);
      env.gain.exponentialRampToValueAtTime(0.0001, time + tailEnd + rel);
    }
  } else if (engine === 'sampler') {
    const buf = samplerStore.getBuffer(patch.samplerId, Boolean(patch.samplerReverse));
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.setValueAtTime(Math.max(0.125, Math.min(8, Math.pow(2, (midi - (patch.samplerRootMidi ?? 60)) / 12))), time);
      const trimS = Math.max(0, Math.min(0.95, patch.samplerStart01 ?? 0)) * buf.duration;
      const trimE = Math.max(trimS + 0.02, Math.min(1, patch.samplerEnd01 ?? 1) * buf.duration);
      src.loop = Boolean(patch.samplerLoop);
      if (src.loop) { src.loopStart = trimS; src.loopEnd = trimE; src.start(time, trimS); }
      else { src.start(time, trimS, Math.max(0.02, trimE - trimS)); }
      src.stop(stopTime);
      const sg = ctx.createGain();
      sg.gain.value = 1.65;
      src.connect(sg); sg.connect(sourceBus);
      stoppable.push(src);
    } else {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      applyPitchEnvelope(osc, freq);
      osc.connect(sourceBus); osc.start(time); osc.stop(stopTime);
      stoppable.push(osc); freqTargets.push(osc);
    }
  } else if (engine === 'wavetable') {
    const waves = getPeriodicWavetables(ctx, patch.wtTable ?? 'vocal');
    const pos = Math.max(0, Math.min(1, (patch.wtPosition ?? 0.35) + wtPosStaticOff));
    const scaled = pos * (waves.length - 1);
    const fA = Math.min(waves.length - 2, Math.floor(scaled));
    const mixB = scaled - fA;
    const uni = Math.max(1, Math.min(5, Math.round(patch.unisonVoices ?? 2)));
    const spread01 = Math.max(0, Math.min(1, (patch.unisonSpread ?? 45) / 100));
    const norm = 1 / Math.sqrt(uni * 0.7);

    for (let v = 0; v < uni; v++) {
      const detune = uni === 1 ? 0 : ((v / (uni - 1)) * 2 - 1) * patch.detune;
      const panNode = ctx.createStereoPanner();
      panNode.pan.value = uni === 1 ? 0 : ((v / (uni - 1)) * 2 - 1) * spread01;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.setPeriodicWave(waves[fA]); oscB.setPeriodicWave(waves[fA + 1]);
      applyPitchEnvelope(oscA, freq); applyPitchEnvelope(oscB, freq);
      oscA.detune.setValueAtTime(detune, time); oscB.detune.setValueAtTime(detune, time);
      const gA = ctx.createGain(); gA.gain.setValueAtTime((1 - mixB) * norm, time);
      const gB = ctx.createGain(); gB.gain.setValueAtTime(mixB * norm, time);
      wtFrameGains.push(gB);
      oscA.connect(gA); oscB.connect(gB); gA.connect(panNode); gB.connect(panNode); panNode.connect(sourceBus);
      oscA.start(time); oscB.start(time); oscA.stop(stopTime); oscB.stop(stopTime);
      stoppable.push(oscA, oscB); freqTargets.push(oscA, oscB);
    }
  } else if (engine === 'fm4') {
    const opsCfg = patch.fm4Ops ?? DEFAULT_FM4_OPS;
    const alg = patch.fm4Algorithm ?? 'serial';
    const fb = Math.max(0, Math.min(1, patch.fm4Feedback ?? 0));
    const ops = opsCfg.map((cfg) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      applyPitchEnvelope(osc, Math.max(20, Math.min(16000, freq * Math.max(0.25, cfg.ratio))));
      const g = ctx.createGain();
      const startLevel = Math.max(0.001, cfg.level * fmStaticMult);
      g.gain.setValueAtTime(startLevel, time);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, startLevel * 0.08), time + Math.max(0.04, cfg.decay));
      osc.connect(g); osc.start(time); osc.stop(stopTime);
      stoppable.push(osc);
      return { osc, g };
    });
    freqTargets.push(ops[0].osc);
    if (fb > 0.02) {
      const fbGain = ctx.createGain();
      fbGain.gain.value = fb * freq * 0.85;
      ops[3].g.connect(fbGain); fbGain.connect(ops[3].osc.frequency);
    }
    const scaleMod = (opIdx: number, depthHz: number) => {
      const mg = ctx.createGain();
      mg.gain.value = depthHz;
      ops[opIdx].g.connect(mg);
      fmModGains.push(mg);
      return mg;
    };
    if (alg === 'serial') {
      scaleMod(3, freq * 3.5).connect(ops[2].osc.frequency);
      scaleMod(2, freq * 3.2).connect(ops[1].osc.frequency);
      scaleMod(1, freq * 3.0).connect(ops[0].osc.frequency);
      ops[0].g.connect(sourceBus);
    } else if (alg === 'stack2x2') {
      scaleMod(3, freq * 3.0).connect(ops[2].osc.frequency);
      scaleMod(1, freq * 3.0).connect(ops[0].osc.frequency);
      ops[0].g.connect(sourceBus);
      const g2 = ctx.createGain(); g2.gain.value = 0.65;
      ops[2].g.connect(g2); g2.connect(sourceBus);
    } else if (alg === 'branched') {
      [1, 2, 3].forEach((i) => scaleMod(i, freq * 2.5).connect(ops[0].osc.frequency));
      ops[0].g.connect(sourceBus);
    } else {
      ops.forEach((op) => {
        const pg = ctx.createGain(); pg.gain.value = 0.36;
        op.g.connect(pg); pg.connect(sourceBus);
      });
    }
  } else if (engine === 'fm') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = patch.wave; mod.type = 'sine';
    applyPitchEnvelope(carrier, freq);
    mod.frequency.setValueAtTime(freq * (patch.fmRatio ?? 2), time);
    const depth = Math.max(0, (patch.fmDepth ?? 320) * fmStaticMult);
    modGain.gain.setValueAtTime(Math.max(0.01, depth * (0.45 + 0.55 * velFactor)), time);
    modGain.gain.exponentialRampToValueAtTime(Math.max(0.1, depth * 0.08), time + Math.max(0.04, patch.fmDecay ?? 0.35));
    fmModGains.push(modGain);
    mod.connect(modGain); modGain.connect(carrier.frequency); carrier.connect(sourceBus);
    carrier.start(time); mod.start(time); carrier.stop(stopTime); mod.stop(stopTime);
    stoppable.push(carrier, mod); freqTargets.push(carrier);
  } else if (engine === 'additive') {
    const drawbars = patch.drawbars ?? [1, 0.55, 0.4, 0.2, 0.15, 0.08];
    const norm = Math.max(1, drawbars.reduce((s, v) => s + v, 0));
    HARMONIC_RATIOS.forEach((h, i) => {
      const level = drawbars[i] ?? 0;
      if (level <= 0.01) return;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      applyPitchEnvelope(osc, Math.min(18000, freq * h));
      osc.detune.setValueAtTime((i % 2 === 0 ? -1 : 1) * patch.detune * 0.25, time);
      const hg = ctx.createGain(); hg.gain.value = (level / norm) * 1.45;
      osc.connect(hg); hg.connect(sourceBus); osc.start(time); osc.stop(stopTime);
      stoppable.push(osc); freqTargets.push(osc);
    });
  } else if (engine === 'pluck') {
    const src = ctx.createBufferSource();
    src.buffer = buildKarplusPluckBuffer(ctx, freq, Math.max(0.35, durSec + rel), patch.pluckDamping ?? 0.55, velFactor);
    const boost = ctx.createGain(); boost.gain.value = 1.6;
    src.connect(boost); boost.connect(sourceBus); src.start(time); src.stop(stopTime);
    stoppable.push(src);
  } else if (engine === 'formant') {
    const formants = patch.vowelMorph !== undefined
      ? getMorphedFormants((patch.vowelMorph / 100) + vowelStaticOff)
      : (VOWEL_FORMANTS_3[patch.formantVowel ?? 'a'] ?? VOWEL_FORMANTS_3.a);
    const o1 = ctx.createOscillator(); const o2 = ctx.createOscillator();
    o1.type = 'sawtooth'; o2.type = 'sawtooth';
    applyPitchEnvelope(o1, freq); applyPitchEnvelope(o2, freq);
    o1.detune.setValueAtTime(-patch.detune, time); o2.detune.setValueAtTime(patch.detune, time);
    [[formants[0], 1.5, 1.55], [formants[1], 2, 1.1], [formants[2], 2.5, 0.55]].forEach(([f, qAdd, gain], idx) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.setValueAtTime(f, time);
      bp.Q.value = Math.max(idx === 2 ? 4 : 3, Math.min(11 + idx * 1.5, patch.res + qAdd));
      const g = ctx.createGain(); g.gain.value = gain;
      o1.connect(bp); o2.connect(bp); bp.connect(g); g.connect(sourceBus);
      formantFilters.push(bp);
    });
    o1.start(time); o2.start(time); o1.stop(stopTime); o2.stop(stopTime);
    stoppable.push(o1, o2); freqTargets.push(o1, o2);
  } else if (engine === 'pad') {
    const spread01 = Math.max(0, Math.min(1, (patch.unisonSpread ?? 65) / 100));
    const intervals = [0, 0, 7, 12];
    const detunes = [-patch.detune, patch.detune, -patch.detune * 0.5, patch.detune * 0.7];
    const pans = [-spread01, spread01, -spread01 * 0.45, spread01 * 0.45];
    const mix = [0.42, 0.42, 0.24, 0.28];
    intervals.forEach((semi, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? patch.wave : (patch.wave2 ?? 'triangle');
      applyPitchEnvelope(osc, freq * Math.pow(2, semi / 12));
      osc.detune.setValueAtTime(detunes[idx], time);
      const panNode = ctx.createStereoPanner(); panNode.pan.value = pans[idx];
      const g = ctx.createGain(); g.gain.value = mix[idx];
      osc.connect(g); g.connect(panNode); panNode.connect(sourceBus);
      osc.start(time); osc.stop(stopTime);
      stoppable.push(osc); freqTargets.push(osc);
    });
  } else {
    const voices = Math.max(1, Math.min(5, Math.round(patch.unisonVoices ?? 2)));
    const spread01 = Math.max(0, Math.min(1, (patch.unisonSpread ?? 0) / 100));
    const o2Semi = patch.o2Semitones ?? 0;
    const o2Wave = patch.wave2 ?? patch.wave;
    const usePwm = patch.wave === 'square' && patch.pulseWidth !== undefined && Math.abs(patch.pulseWidth - 0.5) > 0.02;
    const voiceNorm = 1 / Math.sqrt(Math.max(1, voices * 0.68));

    for (let v = 0; v < voices; v++) {
      const targetFreq = voices > 1 && v === voices - 1 && o2Semi ? midiToFreq(midi + o2Semi) : freq;
      const det = voices === 1 ? 0 : ((v / (voices - 1)) * 2 - 1) * patch.detune;
      const panNode = ctx.createStereoPanner();
      panNode.pan.value = voices === 1 ? 0 : ((v / (voices - 1)) * 2 - 1) * spread01;
      const vg = ctx.createGain(); vg.gain.value = voiceNorm;
      vg.connect(panNode); panNode.connect(sourceBus);

      if (usePwm && v % 2 === 0) {
        const saw1 = ctx.createOscillator(); const saw2 = ctx.createOscillator();
        saw1.type = 'sawtooth'; saw2.type = 'sawtooth';
        applyPitchEnvelope(saw1, targetFreq); applyPitchEnvelope(saw2, targetFreq);
        saw1.detune.setValueAtTime(det, time); saw2.detune.setValueAtTime(det, time);
        const inv = ctx.createGain(); inv.gain.value = -1;
        const dly = ctx.createDelay(0.05);
        dly.delayTime.setValueAtTime(Math.min(0.045, Math.max(0.05, Math.min(0.95, patch.pulseWidth ?? 0.5)) / Math.max(25, targetFreq)), time);
        pwmDelays.push(dly);
        saw1.connect(vg); saw2.connect(inv); inv.connect(dly); dly.connect(vg);
        saw1.start(time); saw2.start(time); saw1.stop(stopTime); saw2.stop(stopTime);
        stoppable.push(saw1, saw2); freqTargets.push(saw1, saw2);
      } else {
        const osc = ctx.createOscillator();
        osc.type = v % 2 === 0 ? patch.wave : o2Wave;
        applyPitchEnvelope(osc, targetFreq);
        osc.detune.setValueAtTime(det, time);
        osc.connect(vg); osc.start(time); osc.stop(stopTime);
        stoppable.push(osc); freqTargets.push(osc);
      }
    }

    if ((patch.subMix ?? 0) > 0.01) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      applyPitchEnvelope(sub, freq * 0.5);
      const sg = ctx.createGain(); sg.gain.value = Math.min(1, patch.subMix ?? 0) * 0.85;
      sub.connect(sg); sg.connect(sourceBus); sub.start(time); sub.stop(stopTime);
      stoppable.push(sub); freqTargets.push(sub);
    }
  }

  // Wavefolder + Ring Mod + Pre/Post Drive + Filter
  let chainNode: AudioNode = sourceBus;
  if ((patch.wavefold ?? 0) > 0.5) {
    const foldWs = ctx.createWaveShaper();
    foldWs.curve = makeWavefoldCurve(patch.wavefold ?? 0);
    chainNode.connect(foldWs);
    chainNode = foldWs;
  }

  const ringMix = Math.max(0, Math.min(1, (patch.ringModMix ?? 0) / 100));
  if (ringMix > 0.01) {
    const dryG = ctx.createGain(); dryG.gain.value = 1 - ringMix * 0.7;
    const wetG = ctx.createGain(); wetG.gain.value = 0;
    const rmGain = ctx.createGain(); rmGain.gain.value = ringMix * 1.15;
    const rmOsc = ctx.createOscillator();
    rmOsc.type = 'sine';
    rmOsc.frequency.setValueAtTime(Math.max(20, Math.min(12000, freq * (patch.ringModRatio ?? 2))), time);
    rmOsc.connect(wetG.gain);
    const merge = ctx.createGain();
    chainNode.connect(dryG); dryG.connect(merge);
    chainNode.connect(wetG); wetG.connect(rmGain); rmGain.connect(merge);
    rmOsc.start(time); rmOsc.stop(stopTime);
    stoppable.push(rmOsc);
    chainNode = merge;
  }

  const driveAmt = patch.drive ?? 0;
  const drivePre = (patch.drivePosition ?? 'post') === 'pre';
  const addDrive = (node: AudioNode) => {
    const ws = ctx.createWaveShaper();
    ws.curve = makeDriveCurveByMode(driveAmt, 'soft');
    node.connect(ws);
    return ws;
  };
  if (driveAmt > 1 && drivePre) chainNode = addDrive(chainNode);
  chainNode.connect(filter);
  const afterFilter: AudioNode = filter2 ? (filter.connect(filter2), filter2) : filter;
  afterFilter.connect(env);

  let outNode: AudioNode = env;
  if (driveAmt > 1 && !drivePre) outNode = addDrive(outNode);
  outNode.connect(voicePan);
  voicePan.connect(dest);

  // LFO 1 + LFO 2 + Mod Matrix
  const lfo1Rate = getLfoRateHz(patch.lfoRate, patch.lfoSync, patch.lfoDivision, bpm);
  const lfo2Rate = getLfoRateHz(patch.lfo2Rate ?? 1.5, patch.lfo2Sync, patch.lfo2Division, bpm);
  const lfo1Node = patch.lfoDepth > 0 || routes.some((r) => r.source === 'lfo1')
    ? createLfoSource(ctx, patch.lfoWave || 'sine', lfo1Rate, time, stopTime, stoppable) : null;
  const lfo2Node = (patch.lfo2Depth ?? 0) > 0 && routes.some((r) => r.source === 'lfo2')
    ? createLfoSource(ctx, patch.lfo2Wave || 'sine', lfo2Rate, time, stopTime, stoppable) : null;

  const connectMod = (srcNode: AudioNode, target: string, amountPct: number) => {
    const a = amountPct / 100;
    const g = ctx.createGain();
    if (target === 'cutoff' || target === 'filter') {
      g.gain.value = a * effCutoff * 0.72;
      srcNode.connect(g); g.connect(filter.frequency); filter2 && g.connect(filter2.frequency);
    } else if (target === 'res') {
      g.gain.value = a * 6;
      srcNode.connect(g); g.connect(filter.Q);
    } else if (target === 'pitch' && freqTargets.length) {
      const targetDepth = a * 38;
      if (vibratoDelaySec > 0.01) {
        // Delayed expressive vibrato: straight onset, blooms naturally on sustained notes
        g.gain.setValueAtTime(0.0001, time);
        g.gain.setValueAtTime(0.0001, time + vibratoDelaySec);
        g.gain.linearRampToValueAtTime(targetDepth, time + vibratoDelaySec + vibratoFadeSec);
      } else {
        g.gain.value = targetDepth;
      }
      srcNode.connect(g); freqTargets.forEach((o) => g.connect(o.detune));
    } else if (target === 'amp') {
      g.gain.value = a * peak * 0.5;
      srcNode.connect(g); g.connect(env.gain);
    } else if (target === 'pan') {
      g.gain.value = Math.max(-1, Math.min(1, a));
      srcNode.connect(g); g.connect(voicePan.pan);
    } else if (target === 'wtPos' && wtFrameGains.length) {
      g.gain.value = a * 0.45;
      srcNode.connect(g); wtFrameGains.forEach((fg) => g.connect(fg.gain));
    } else if (target === 'pwm' && pwmDelays.length) {
      g.gain.value = a * (0.28 / Math.max(40, freq));
      srcNode.connect(g); pwmDelays.forEach((d) => g.connect(d.delayTime));
    } else if (target === 'fmDepth' && fmModGains.length) {
      g.gain.value = a * freq * 1.4;
      srcNode.connect(g); fmModGains.forEach((mg) => g.connect(mg.gain));
    } else if (target === 'vowel' && formantFilters.length) {
      g.gain.value = a * 420;
      srcNode.connect(g); formantFilters.forEach((ff) => g.connect(ff.frequency));
    }
  };

  if (lfo1Node && patch.lfoDepth > 0) connectMod(lfo1Node, patch.lfoTarget, patch.lfoDepth);
  routes.forEach((r) => {
    if (r.source === 'lfo1' && lfo1Node) connectMod(lfo1Node, r.target, r.amount);
    else if (r.source === 'lfo2' && lfo2Node) connectMod(lfo2Node, r.target, r.amount * ((patch.lfo2Depth ?? 100) / 100));
  });

  const noiseAmt = acousticHandlesNoise ? 0 : (patch.noiseAmount ?? 0);
  const nBuf = noiseAmt > 0 ? getNoiseBuffer(ctx, patch.noiseColor ?? 'white', noiseBuffer) : null;
  if (noiseAmt > 0 && nBuf) {
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = nBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(Math.max(260, Math.min(8200, freq * 2.5)), time);
    bp.Q.value = patch.noiseContinuous ? 0.8 : 1.4;
    const ng = ctx.createGain();
    if (patch.noiseContinuous) {
      nSrc.loop = true;
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(peak * noiseAmt * 0.65, time + att);
      ng.gain.setValueAtTime(peak * noiseAmt * 0.55, time + holdEnd);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);
      nSrc.start(time); nSrc.stop(stopTime);
    } else {
      const burstDur = Math.min(0.14, att + 0.045);
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(peak * noiseAmt, time + Math.min(0.015, att));
      ng.gain.exponentialRampToValueAtTime(0.0001, time + burstDur);
      nSrc.start(time); nSrc.stop(time + burstDur + 0.02);
    }
    nSrc.connect(bp); bp.connect(ng); ng.connect(voicePan);
    stoppable.push(nSrc);
  }

  return {
    stopAt: (when: number) => {
      try {
        env.gain.cancelScheduledValues(when);
        env.gain.setTargetAtTime(0.0001, when, 0.015);
        stoppable.forEach((n) => { try { n.stop(when + 0.08); } catch { /* Already stopped */ } });
      } catch { /* Ignore teardown errors */ }
    },
  };
}
