import { DRUM_KITS, type DrumKitDef } from '../core/constants';
import { midiToFreq } from '../core/theory';
import type { DelayDivision, DrumKitId, ReverbType, SynthPatch, VowelType } from '../core/types';

export interface ActiveVoice {
  stopAt: (when: number) => void;
}

const VOWEL_FORMANTS: Record<VowelType, [number, number]> = {
  a: [730, 1090],
  e: [530, 1840],
  i: [300, 2290],
  o: [570, 840],
  u: [320, 870],
};

const HARMONIC_RATIOS = [1, 2, 3, 4, 6, 8];

export function getDrumKit(id: DrumKitId): DrumKitDef {
  return DRUM_KITS.find((k) => k.id === id) ?? DRUM_KITS[0];
}

export function getDelaySeconds(division: DelayDivision, bpm: number): number {
  const beatSec = 60 / Math.max(40, Math.min(240, bpm));
  switch (division) {
    case '1/8': return beatSec * 0.5;
    case '1/8d': return beatSec * 0.75;
    case '1/4': return beatSec;
    case '1/4d': return beatSec * 1.5;
    case '3/16': return beatSec * 0.75;
    default: return beatSec * 0.75;
  }
}

export function makeDriveCurve(amountPct: number): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(0, amountPct) * 0.55;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = k === 0 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export function createNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.max(1, ctx.sampleRate), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

export function buildReverbImpulse(ctx: BaseAudioContext, type: ReverbType): AudioBuffer {
  const params: Record<ReverbType, { sec: number; decay: number; brightness: number }> = {
    room:      { sec: 0.48, decay: 3.4, brightness: 0.7 },
    hall:      { sec: 1.55, decay: 2.7, brightness: 0.85 },
    cathedral: { sec: 3.1,  decay: 2.1, brightness: 0.78 },
    plate:     { sec: 1.15, decay: 2.5, brightness: 1.0 },
  };
  const cfg = params[type] ?? params.hall;
  const irLen = Math.floor(ctx.sampleRate * cfg.sec);
  const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = irBuf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < irLen; i++) {
      const white = Math.random() * 2 - 1;
      lp = lp + (white - lp) * cfg.brightness;
      const env = Math.pow(1 - i / irLen, cfg.decay);
      data[i] = lp * env;
    }
  }
  return irBuf;
}

function buildKarplusPluckBuffer(
  ctx: BaseAudioContext,
  freq: number,
  durSec: number,
  damping01: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const safeFreq = Math.max(40, Math.min(4000, freq));
  const length = Math.min(sr * 3, Math.max(Math.floor(sr * 0.2), Math.floor(sr * durSec)));
  const buf = ctx.createBuffer(1, length, sr);
  const out = buf.getChannelData(0);
  const period = Math.max(2, Math.round(sr / safeFreq));
  const ring = new Float32Array(period);
  for (let i = 0; i < period; i++) {
    ring[i] = Math.random() * 2 - 1;
  }
  const damp = 0.2 + Math.max(0, Math.min(1, damping01)) * 0.75;
  const feedback = 0.992 - (1 - damp) * 0.009;
  let ptr = 0;
  let prev = 0;
  for (let i = 0; i < length; i++) {
    const cur = ring[ptr];
    const next = 0.5 * (cur + prev) * feedback;
    out[i] = cur;
    ring[ptr] = next;
    prev = cur;
    ptr = (ptr + 1) % period;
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
  prevMidi?: number | null;
}

/**
 * Multi-engine Web Audio voice synthesizer supporting 6 synthesis engines:
 * 'analog' | 'fm' | 'additive' | 'pluck' | 'formant' | 'pad'.
 * Compatible with both live AudioContext and OfflineAudioContext.
 */
export function synthesizeSynthVoice(opts: SynthVoiceOptions): ActiveVoice {
  const { ctx, noiseBuffer, midi, time, durSec, vel, dest, vol, patch, prevMidi } = opts;
  const engine = patch.engine ?? 'analog';
  const freq = midiToFreq(midi);
  const glide = patch.glide ?? 0;
  const startFreq =
    glide > 0.005 && prevMidi !== null && prevMidi !== undefined && prevMidi !== midi
      ? midiToFreq(prevMidi)
      : freq;

  const velSens = (patch.velSens ?? 85) / 100;
  const velFactor = 1 - velSens + velSens * Math.max(0.05, Math.min(1, vel));
  const peak = Math.max(0.001, velFactor * vol * 0.34);

  const att = Math.max(0.005, patch.att);
  const dec = Math.max(0.02, patch.dec);
  const sus = Math.max(0.01, patch.sus) * peak;
  const rel = Math.max(0.04, patch.rel);
  const holdEnd = Math.max(att + dec, durSec);
  const stopTime = time + holdEnd + rel + 0.06;

  // Source mix node feeding filter -> amp env -> optional voice drive -> dest
  const sourceBus = ctx.createGain();
  sourceBus.gain.value = 1;

  const filter = ctx.createBiquadFilter();
  filter.type = patch.filterType ?? 'lowpass';
  const baseCutoff = Math.max(60, Math.min(18000, patch.cutoff));
  filter.frequency.setValueAtTime(baseCutoff, time);
  filter.Q.setValueAtTime(Math.max(0.4, Math.min(18, patch.res)), time);

  const fEnvAmt = patch.filterEnvAmt ?? 0;
  if (fEnvAmt > 0 && (filter.type === 'lowpass' || filter.type === 'bandpass')) {
    const fDec = Math.max(0.03, patch.filterEnvDec ?? dec);
    const peakCut = Math.max(80, Math.min(18000, baseCutoff * (1 + fEnvAmt)));
    filter.frequency.setValueAtTime(peakCut, time);
    filter.frequency.exponentialRampToValueAtTime(baseCutoff, time + att + fDec);
  }

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, time + att);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, sus), time + att + dec);
  env.gain.setValueAtTime(Math.max(0.0001, sus), time + holdEnd);
  env.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);

  const stoppable: Array<{ stop: (t: number) => void }> = [];
  const freqTargets: OscillatorNode[] = [];

  const applyPitchEnvelope = (osc: OscillatorNode, targetFreq: number) => {
    const pEnv = patch.pitchEnvAmt ?? 0;
    if (pEnv !== 0) {
      const startP = targetFreq * Math.pow(2, pEnv / 12);
      const pDec = Math.max(0.01, patch.pitchEnvDec ?? 0.045);
      osc.frequency.setValueAtTime(Math.max(20, Math.min(18000, startP)), time);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, Math.min(18000, targetFreq)), time + pDec);
    } else if (glide > 0.005 && startFreq !== freq) {
      const ratio = targetFreq / freq;
      osc.frequency.setValueAtTime(Math.max(20, startFreq * ratio), time);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, targetFreq), time + glide);
    } else {
      osc.frequency.setValueAtTime(Math.max(20, targetFreq), time);
    }
  };

  if (engine === 'fm') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = patch.wave;
    mod.type = 'sine';
    applyPitchEnvelope(carrier, freq);
    const ratio = patch.fmRatio ?? 2;
    mod.frequency.setValueAtTime(freq * ratio, time);
    const depth = Math.max(0, patch.fmDepth ?? 320);
    const fmDec = Math.max(0.04, patch.fmDecay ?? 0.35);
    modGain.gain.setValueAtTime(Math.max(0.01, depth * (0.45 + 0.55 * velFactor)), time);
    modGain.gain.exponentialRampToValueAtTime(Math.max(0.1, depth * 0.08), time + fmDec);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(sourceBus);
    carrier.start(time);
    mod.start(time);
    carrier.stop(stopTime);
    mod.stop(stopTime);
    stoppable.push(carrier, mod);
    freqTargets.push(carrier);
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
      const hg = ctx.createGain();
      hg.gain.value = (level / norm) * 1.45;
      osc.connect(hg);
      hg.connect(sourceBus);
      osc.start(time);
      osc.stop(stopTime);
      stoppable.push(osc);
      freqTargets.push(osc);
    });
  } else if (engine === 'pluck') {
    const buf = buildKarplusPluckBuffer(ctx, freq, Math.max(0.35, durSec + rel), patch.pluckDamping ?? 0.55);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const boost = ctx.createGain();
    boost.gain.value = 1.6;
    src.connect(boost);
    boost.connect(sourceBus);
    src.start(time);
    src.stop(stopTime);
    stoppable.push(src);
  } else if (engine === 'formant') {
    const v = patch.formantVowel ?? 'a';
    const [f1, f2] = VOWEL_FORMANTS[v] ?? VOWEL_FORMANTS.a;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'sawtooth';
    applyPitchEnvelope(o1, freq);
    applyPitchEnvelope(o2, freq);
    o1.detune.setValueAtTime(-patch.detune, time);
    o2.detune.setValueAtTime(patch.detune, time);

    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(f1, time);
    bp1.Q.value = Math.max(3, Math.min(10, patch.res + 1.5));

    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(f2, time);
    bp2.Q.value = Math.max(3, Math.min(12, patch.res + 2));

    const g1 = ctx.createGain();
    g1.gain.value = 1.65;
    const g2 = ctx.createGain();
    g2.gain.value = 1.15;

    o1.connect(bp1);
    o2.connect(bp1);
    o1.connect(bp2);
    o2.connect(bp2);
    bp1.connect(g1);
    bp2.connect(g2);
    g1.connect(sourceBus);
    g2.connect(sourceBus);
    o1.start(time);
    o2.start(time);
    o1.stop(stopTime);
    o2.stop(stopTime);
    stoppable.push(o1, o2);
    freqTargets.push(o1, o2);
  } else if (engine === 'pad') {
    const intervals = [0, 0, 7, 12];
    const detunes = [-patch.detune, patch.detune, -patch.detune * 0.5, patch.detune * 0.7];
    const mix = [0.42, 0.42, 0.24, 0.28];
    intervals.forEach((semi, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? patch.wave : (patch.wave2 ?? 'triangle');
      applyPitchEnvelope(osc, freq * Math.pow(2, semi / 12));
      osc.detune.setValueAtTime(detunes[idx], time);
      const g = ctx.createGain();
      g.gain.value = mix[idx];
      osc.connect(g);
      g.connect(sourceBus);
      osc.start(time);
      osc.stop(stopTime);
      stoppable.push(osc);
      freqTargets.push(osc);
    });
  } else {
    // Analog subtractive engine (supports 1–5 unison voices, Osc 2 wave/offset, Sub osc)
    const voices = Math.max(1, Math.min(5, Math.round(patch.unisonVoices ?? 2)));
    const o2Semi = patch.o2Semitones ?? 0;
    const o2Wave = patch.wave2 ?? patch.wave;
    const o2Mix = patch.o2Mix ?? (o2Semi ? 0.45 : 1.0);
    const voiceNorm = 1 / Math.sqrt(Math.max(1, voices * 0.65));

    if (voices <= 2) {
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      o1.type = patch.wave;
      o2.type = o2Wave;
      applyPitchEnvelope(o1, freq);
      applyPitchEnvelope(o2, o2Semi ? midiToFreq(midi + o2Semi) : freq);
      o1.detune.setValueAtTime(-patch.detune, time);
      o2.detune.setValueAtTime(patch.detune, time);
      const o2Gain = ctx.createGain();
      o2Gain.gain.value = o2Mix;
      o1.connect(sourceBus);
      o2.connect(o2Gain);
      o2Gain.connect(sourceBus);
      o1.start(time);
      o2.start(time);
      o1.stop(stopTime);
      o2.stop(stopTime);
      stoppable.push(o1, o2);
      freqTargets.push(o1, o2);
    } else {
      for (let v = 0; v < voices; v++) {
        const osc = ctx.createOscillator();
        osc.type = v % 2 === 0 ? patch.wave : o2Wave;
        applyPitchEnvelope(osc, v === voices - 1 && o2Semi ? midiToFreq(midi + o2Semi) : freq);
        const spread = ((v / (voices - 1)) * 2 - 1) * patch.detune;
        osc.detune.setValueAtTime(spread, time);
        const vg = ctx.createGain();
        vg.gain.value = voiceNorm;
        osc.connect(vg);
        vg.connect(sourceBus);
        osc.start(time);
        osc.stop(stopTime);
        stoppable.push(osc);
        freqTargets.push(osc);
      }
    }

    // Optional -1 octave sub oscillator
    if ((patch.subMix ?? 0) > 0.01) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      applyPitchEnvelope(sub, freq * 0.5);
      const sg = ctx.createGain();
      sg.gain.value = Math.min(1, patch.subMix ?? 0) * 0.85;
      sub.connect(sg);
      sg.connect(sourceBus);
      sub.start(time);
      sub.stop(stopTime);
      stoppable.push(sub);
      freqTargets.push(sub);
    }
  }

  // Optional LFO modulation
  if (patch.lfoDepth > 0) {
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.type = patch.lfoWave || 'sine';
    lfo.frequency.setValueAtTime(Math.max(0.1, patch.lfoRate), time);
    if (patch.lfoTarget === 'filter') {
      lg.gain.value = (patch.lfoDepth / 100) * baseCutoff * 0.6;
      lfo.connect(lg);
      lg.connect(filter.frequency);
    } else if (patch.lfoTarget === 'pitch' && freqTargets.length) {
      lg.gain.value = (patch.lfoDepth / 100) * 32;
      lfo.connect(lg);
      freqTargets.forEach((o) => lg.connect(o.detune));
    } else {
      lg.gain.value = (patch.lfoDepth / 100) * peak * 0.5;
      lfo.connect(lg);
      lg.connect(env.gain);
    }
    lfo.start(time);
    lfo.stop(stopTime);
    stoppable.push(lfo);
  }

  // Optional breath / hammer / bow transient noise burst
  const noiseAmt = patch.noiseAmount ?? 0;
  if (noiseAmt > 0 && noiseBuffer) {
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(Math.max(380, Math.min(6200, freq * 2.5)), time);
    bp.Q.value = patch.noiseContinuous ? 0.9 : 1.4;
    const ng = ctx.createGain();
    if (patch.noiseContinuous) {
      nSrc.loop = true;
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(peak * noiseAmt * 0.6, time + att);
      ng.gain.setValueAtTime(peak * noiseAmt * 0.5, time + holdEnd);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);
      nSrc.start(time);
      nSrc.stop(stopTime);
    } else {
      const burstDur = Math.min(0.14, att + 0.045);
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(peak * noiseAmt, time + Math.min(0.015, att));
      ng.gain.exponentialRampToValueAtTime(0.0001, time + burstDur);
      nSrc.start(time);
      nSrc.stop(time + burstDur + 0.02);
    }
    nSrc.connect(bp);
    bp.connect(ng);
    ng.connect(dest);
    stoppable.push(nSrc);
  }

  sourceBus.connect(filter);
  filter.connect(env);

  if ((patch.drive ?? 0) > 1) {
    const ws = ctx.createWaveShaper();
    ws.curve = makeDriveCurve(patch.drive ?? 0);
    env.connect(ws);
    ws.connect(dest);
  } else {
    env.connect(dest);
  }

  return {
    stopAt: (when: number) => {
      try {
        env.gain.cancelScheduledValues(when);
        env.gain.setTargetAtTime(0.0001, when, 0.015);
        stoppable.forEach((n) => {
          try {
            n.stop(when + 0.08);
          } catch {
            // Already stopped
          }
        });
      } catch {
        // Ignore teardown errors
      }
    },
  };
}

/**
 * 8-voice synthesized drum kit supporting multiple kit presets.
 */
export function synthesizeDrumVoice(
  ctx: BaseAudioContext,
  noiseBuffer: AudioBuffer,
  dest: AudioNode,
  kit: DrumKitDef,
  midi: number,
  time: number,
  vel: number,
  vol: number,
  onKick?: (when: number) => void
): void {
  const gVal = Math.max(0.001, vel * vol);

  const connectWithDrive = (node: AudioNode) => {
    if (kit.drive > 1) {
      const ws = ctx.createWaveShaper();
      ws.curve = makeDriveCurve(kit.drive);
      node.connect(ws);
      ws.connect(dest);
    } else {
      node.connect(dest);
    }
  };

  if (midi === 36) {
    // Kick
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kit.kickFreq, time);
    osc.frequency.exponentialRampToValueAtTime(kit.kickEnd, time + 0.11);
    g.gain.setValueAtTime(gVal * 0.95, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + kit.kickDecay);
    osc.connect(g);
    connectWithDrive(g);
    osc.start(time);
    osc.stop(time + kit.kickDecay + 0.03);
    onKick?.(time);
  } else if (midi === 38) {
    // Snare
    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(kit.snareFreq, time);
    body.frequency.exponentialRampToValueAtTime(kit.snareFreq * 0.56, time + 0.085);
    bg.gain.setValueAtTime(gVal * 0.44, time);
    bg.gain.exponentialRampToValueAtTime(0.001, time + 0.13);
    body.connect(bg);
    connectWithDrive(bg);
    body.start(time);
    body.stop(time + 0.15);

    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = kit.snareTone;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(gVal * 0.52, time);
    ng.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    n.connect(hp);
    hp.connect(ng);
    connectWithDrive(ng);
    n.start(time);
    n.stop(time + 0.17);
  } else if (midi === 39) {
    // Multi-tap Hand Clap
    [0, 0.011, 0.022].forEach((offset, idx) => {
      const n = ctx.createBufferSource();
      n.buffer = noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1450 + idx * 180;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      const tail = idx === 2 ? 0.14 : 0.025;
      g.gain.setValueAtTime(gVal * (idx === 2 ? 0.55 : 0.4), time + offset);
      g.gain.exponentialRampToValueAtTime(0.001, time + offset + tail);
      n.connect(bp);
      bp.connect(g);
      connectWithDrive(g);
      n.start(time + offset);
      n.stop(time + offset + tail + 0.02);
    });
  } else if (midi === 42) {
    // Closed Hi-Hat
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = kit.hatCut;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gVal * 0.28, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + kit.hatDecay);
    n.connect(hp);
    hp.connect(g);
    g.connect(dest);
    n.start(time);
    n.stop(time + kit.hatDecay + 0.02);
  } else if (midi === 46) {
    // Open Hi-Hat
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = kit.hatCut * 0.88;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gVal * 0.28, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.34);
    n.connect(hp);
    hp.connect(g);
    g.connect(dest);
    n.start(time);
    n.stop(time + 0.36);
  } else if (midi === 45 || midi === 50) {
    // Low / High Tom
    const high = midi === 50;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(high ? 230 : 140, time);
    osc.frequency.exponentialRampToValueAtTime(high ? 105 : 64, time + 0.16);
    g.gain.setValueAtTime(gVal * 0.72, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    osc.connect(g);
    connectWithDrive(g);
    osc.start(time);
    osc.stop(time + 0.3);
  } else if (midi === 37) {
    // Rim / Perc
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, time);
    osc.frequency.exponentialRampToValueAtTime(340, time + 0.035);
    g.gain.setValueAtTime(gVal * 0.42, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + 0.065);
  }
}

/**
 * Encode an AudioBuffer into a standard 16-bit PCM stereo/mono RIFF WAVE byte array.
 */
export function encodeWavBytes(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, channels.length);
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const dataSize = numFrames * numChannels * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buf);
}
