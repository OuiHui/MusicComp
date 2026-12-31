import type { VowelType } from '../core/types';
import {
  BOWED_CONFIGS,
  BRASS_CONFIGS,
  MODAL_CONFIGS,
  PLUCK_CONFIGS,
  SOLO_VOICE_FORMANTS,
  type AcousticBuildInput,
  type AcousticBuildResult,
  type EqBand,
} from './acousticConfigs';
import {
  addContinuousBreath,
  addTransientNoiseBurst,
  applyBodyResonators,
  buildRealisticPluckBuffer,
  getPinkNoise,
  makeBassoonWave,
  makeBowedStringWave,
  makeBrassWave,
  makeClarinetWave,
  makeFluteWave,
  makeGlottalWave,
  makeOboeWave,
  makeSaxWave,
} from './acousticWaves';
import { VOWEL_FORMANTS_3, getMorphedFormants } from './wavetables';

export * from './acousticConfigs';
export * from './acousticWaves';

interface VoiceContext extends AcousticBuildInput {
  pinkNoise: AudioBuffer;
  bus: GainNode;
  stoppable: Array<{ stop: (t: number) => void }>;
  freqTargets: OscillatorNode[];
  formantFilters: BiquadFilterNode[];
}

function buildGrandPianoVoice(v: VoiceContext): AcousticBuildResult {
  const { ctx, pinkNoise, bus, midi, freq, time, stopTime, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const pitchRatioAboveC4 = Math.pow(2, (midi - 60) / 12);
  const keyDecayMult = Math.max(0.24, Math.min(2.6, Math.pow(2, (60 - midi) / 28)));
  const B = midi < 48 ? 0.00018 : midi < 72 ? 0.00032 : 0.00058;
  const maxPartials = midi >= 84 ? 5 : midi >= 72 ? 7 : midi >= 56 ? 9 : 12;
  const unisonCents = midi < 36 ? [0] : midi < 52 ? [-1.1, 1.1] : [-1.8, 0, 1.8];
  const brightExp = 0.55 + velFactor * 0.55;

  for (let u = 0; u < unisonCents.length; u++) {
    const uGain = ctx.createGain();
    uGain.gain.value = 0.72 / Math.sqrt(unisonCents.length);
    uGain.connect(bus);
    for (let n = 1; n <= maxPartials; n++) {
      const pFreq = freq * n * Math.sqrt(1 + B * n * n);
      if (pFreq > 15500) break;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      applyPitchEnvelope(osc, pFreq);
      osc.detune.setValueAtTime(unisonCents[u] + (n > 1 ? (u - 1) * 0.4 : 0), time);
      const pAmp = (1 / Math.pow(n, 1.32 / brightExp)) * (n === 1 ? 1.0 : n === 2 ? 0.68 : 0.75);
      const pDec = Math.max(0.08, (1.55 / Math.pow(n, 0.85)) * keyDecayMult);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(pAmp, time);
      pg.gain.exponentialRampToValueAtTime(Math.max(0.0005, pAmp * 0.04), time + pDec);
      osc.connect(pg);
      pg.connect(uGain);
      osc.start(time);
      osc.stop(stopTime);
      stoppable.push(osc);
      if (n === 1) freqTargets.push(osc);
    }
  }

  addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.048, 320 + pitchRatioAboveC4 * 260, 1.4, 0.34 * velFactor, 'bandpass', 0.002, stoppable);
  addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.016, 2200 + pitchRatioAboveC4 * 800, 1.6, 0.14 * velFactor, 'bandpass', 0.001, stoppable);

  const out = applyBodyResonators(ctx, bus, [
    { type: 'peaking', freq: 175, q: 1.4, gainDb: 2.8 },
    { type: 'peaking', freq: 420, q: 1.5, gainDb: 1.8 },
    { type: 'peaking', freq: 1450, q: 1.3, gainDb: 1.8 },
    { type: 'highshelf', freq: 4200, q: 0.7, gainDb: -1.8 },
  ], time);

  return {
    handled: true,
    output: out,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    gainTrim: 0.82,
    pianoDecay: {
      fastDecaySec: Math.max(0.14, 0.38 * keyDecayMult),
      midLevel: 0.42,
      slowDecaySec: Math.max(0.45, 1.95 * keyDecayMult),
    },
  };
}

function buildElectricPianoVoice(v: VoiceContext): AcousticBuildResult {
  const { ctx, bus, midi, freq, time, stopTime, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const keyDecayMult = Math.max(0.35, Math.min(2.1, Math.pow(2, (60 - midi) / 32)));

  const fund = ctx.createOscillator();
  fund.type = 'sine';
  applyPitchEnvelope(fund, freq);
  const fg = ctx.createGain();
  fg.gain.setValueAtTime(1.0, time);
  fg.gain.exponentialRampToValueAtTime(0.08, time + 1.65 * keyDecayMult);
  fund.connect(fg); fg.connect(bus);
  fund.start(time); fund.stop(stopTime);
  stoppable.push(fund); freqTargets.push(fund);

  const h2 = ctx.createOscillator();
  h2.type = 'sine';
  applyPitchEnvelope(h2, Math.min(14000, freq * 2));
  const h2g = ctx.createGain();
  h2g.gain.setValueAtTime(0.14 + Math.pow(velFactor, 1.8) * 0.28, time);
  h2g.gain.exponentialRampToValueAtTime(0.008, time + 0.55 * keyDecayMult);
  h2.connect(h2g); h2g.connect(bus);
  h2.start(time); h2.stop(stopTime);
  stoppable.push(h2);

  const h3 = ctx.createOscillator();
  h3.type = 'sine';
  applyPitchEnvelope(h3, Math.min(14000, freq * 3));
  const h3g = ctx.createGain();
  h3g.gain.setValueAtTime(0.04 + Math.pow(velFactor, 2.2) * 0.16, time);
  h3g.gain.exponentialRampToValueAtTime(0.001, time + 0.24 * keyDecayMult);
  h3.connect(h3g); h3g.connect(bus);
  h3.start(time); h3.stop(stopTime);
  stoppable.push(h3);

  [7.0, 14.08].forEach((ratio, idx) => {
    const tf = freq * ratio;
    if (tf > 14500) return;
    const tOsc = ctx.createOscillator();
    tOsc.type = 'sine';
    tOsc.frequency.setValueAtTime(tf, time);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime((idx === 0 ? 0.24 : 0.12) * Math.pow(velFactor, 1.2), time);
    tg.gain.exponentialRampToValueAtTime(0.0002, time + (idx === 0 ? 0.14 : 0.055));
    tOsc.connect(tg); tg.connect(bus);
    tOsc.start(time); tOsc.stop(time + 0.2);
    stoppable.push(tOsc);
  });

  const out = applyBodyResonators(ctx, bus, [
    { type: 'peaking', freq: 240, q: 1.2, gainDb: 2.2 },
    { type: 'peaking', freq: 1100, q: 1.1, gainDb: 1.4 },
  ], time);

  return { handled: true, output: out, stoppable, freqTargets, formantFilters, handlesNoise: true, gainTrim: 0.92 };
}

function buildOrganVoice(v: VoiceContext, isPipe: boolean): AcousticBuildResult {
  const { ctx, pinkNoise, bus, patch, freq, time, stopTime, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const bars = patch.drawbars ?? (isPipe ? [1.0, 0.78, 0.56, 0.5, 0.34, 0.22] : [1.0, 0.72, 0.65, 0.3, 0.2, 0.1]);
  const ratios = isPipe ? [0.5, 1, 2, 3, 4, 6] : [1, 2, 3, 4, 6, 8];
  const norm = Math.max(1, bars.reduce((s, val) => s + val, 0));

  ratios.forEach((r, i) => {
    const level = bars[i] ?? 0;
    const targetFreq = freq * r;
    if (level <= 0.01 || targetFreq < 24 || targetFreq > 15500) return;
    const osc = ctx.createOscillator();
    osc.type = isPipe && r >= 1 ? 'triangle' : 'sine';
    applyPitchEnvelope(osc, targetFreq);
    osc.detune.setValueAtTime((i % 2 === 0 ? -1 : 1) * (isPipe ? 1.8 : 0.8), time);
    const hg = ctx.createGain();
    hg.gain.value = (level / norm) * (isPipe ? 1.42 : 1.48);
    osc.connect(hg); hg.connect(bus);
    osc.start(time); osc.stop(stopTime);
    stoppable.push(osc);
    if (i === 1) freqTargets.push(osc);
  });

  if (isPipe) {
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.055, Math.min(4800, freq * 3.5), 2.2, 0.12, 'bandpass', 0.008, stoppable);
  } else {
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.012, 3400, 1.8, 0.18, 'bandpass', 0.001, stoppable);
  }

  const out = applyBodyResonators(ctx, bus, isPipe
    ? [
        { type: 'peaking', freq: 320, q: 1.2, gainDb: 2.0 },
        { type: 'peaking', freq: 1850, q: 1.3, gainDb: 2.0 },
      ]
    : [
        { type: 'peaking', freq: 480, q: 1.2, gainDb: 1.6 },
        { type: 'peaking', freq: 2400, q: 1.4, gainDb: 2.2 },
      ], time);

  return { handled: true, output: out, stoppable, freqTargets, formantFilters, handlesNoise: true, gainTrim: 0.9 };
}

function buildModalVoice(v: VoiceContext, cfg: (typeof MODAL_CONFIGS)[string]): AcousticBuildResult {
  const { ctx, pinkNoise, bus, midi, freq, time, stopTime, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const keyDecayMult = Math.max(0.28, Math.min(2.0, Math.pow(2, (64 - midi) / (30 / Math.max(0.15, cfg.decayKeyScale)))));
  const totalDec = Math.max(0.12, cfg.baseDecaySec * keyDecayMult);

  cfg.partials.forEach((pt, idx) => {
    const pf = freq * pt.ratio;
    if (pf > 16500) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    applyPitchEnvelope(osc, pf);
    if (pt.detuneCents) osc.detune.setValueAtTime(pt.detuneCents, time);
    const pg = ctx.createGain();
    const amp = pt.amp * (idx === 0 ? 1.0 : (0.55 + velFactor * 0.6));
    const pDec = Math.max(0.035, totalDec * pt.decayMult);
    pg.gain.setValueAtTime(amp, time);
    pg.gain.exponentialRampToValueAtTime(0.0002, time + pDec);
    osc.connect(pg); pg.connect(bus);
    osc.start(time); osc.stop(Math.min(stopTime, time + pDec + 0.05));
    stoppable.push(osc);
    if (idx === 0) freqTargets.push(osc);
  });

  addTransientNoiseBurst(
    ctx, pinkNoise, bus, time, cfg.malletDur, cfg.malletFreq, 1.8, cfg.malletGain * velFactor, 'bandpass', 0.001, stoppable
  );
  const out = applyBodyResonators(ctx, bus, cfg.bodyEq, time);
  return { handled: true, output: out, stoppable, freqTargets, formantFilters, handlesNoise: true, gainTrim: cfg.gainTrim ?? 1.0 };
}

function buildKalimbaVoice(v: VoiceContext): AcousticBuildResult {
  const { ctx, pinkNoise, bus, patch, midi, freq, time, stopTime, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const keyDecayMult = Math.max(0.35, Math.min(1.8, Math.pow(2, (66 - midi) / 28)));
  const pSrc = ctx.createBufferSource();
  pSrc.buffer = buildRealisticPluckBuffer(ctx, {
    freq, durSec: Math.max(0.35, 0.9 * keyDecayMult),
    damping01: patch.pluckDamping ?? 0.45, pickPos: 0.31, brightness: 0.62, decayBase: 0.9945, vel01: velFactor,
  });
  const pg = ctx.createGain();
  pg.gain.value = 0.85;
  pSrc.connect(pg); pg.connect(bus);
  pSrc.start(time); pSrc.stop(stopTime);
  stoppable.push(pSrc);

  [[1.0, 0.55, 1.0], [2.95, 0.14, 0.25], [5.4, 0.06, 0.1]].forEach(([ratio, amp, dMult]) => {
    const pf = freq * ratio;
    if (pf > 15000) return;
    const o = ctx.createOscillator();
    o.type = 'sine';
    applyPitchEnvelope(o, pf);
    const g = ctx.createGain();
    const d = Math.max(0.05, 0.72 * keyDecayMult * dMult);
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0003, time + d);
    o.connect(g); g.connect(bus);
    o.start(time); o.stop(Math.min(stopTime, time + d + 0.04));
    stoppable.push(o);
    if (ratio === 1.0) freqTargets.push(o);
  });

  addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.016, 2600, 1.8, 0.1 * velFactor, 'bandpass', 0.001, stoppable);
  const out = applyBodyResonators(ctx, bus, [
    { type: 'peaking', freq: 290, q: 2.2, gainDb: 3.2 },
    { type: 'peaking', freq: 690, q: 2.6, gainDb: 4.0 },
    { type: 'peaking', freq: 3100, q: 1.5, gainDb: 1.8 },
  ], time);
  return { handled: true, output: out, stoppable, freqTargets, formantFilters, handlesNoise: true, gainTrim: 1.05 };
}

function buildPluckVoice(v: VoiceContext, cfg: (typeof PLUCK_CONFIGS)[string]): AcousticBuildResult {
  const { ctx, pinkNoise, bus, instrumentId, patch, freq, time, durSec, stopTime, rel, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const userDamp = patch.pluckDamping ?? cfg.damping;
  const renderDur = Math.max(0.4, Math.min(4.0, durSec + rel + 0.35));
  const mainBuf = buildRealisticPluckBuffer(ctx, {
    freq,
    durSec: renderDur,
    damping01: userDamp,
    pickPos: cfg.pickPos,
    brightness: cfg.brightness,
    decayBase: cfg.decayBase,
    decayKeyScale: cfg.decayKeyScale,
    vel01: velFactor,
    buzz: cfg.buzz,
  });
  const src = ctx.createBufferSource();
  src.buffer = mainBuf;
  const sg = ctx.createGain();
  sg.gain.value = 1.52;
  src.connect(sg); sg.connect(bus);
  src.start(time); src.stop(stopTime);
  stoppable.push(src);

  if (cfg.twinCourse || cfg.twinOctave) {
    const twinFreq = cfg.twinOctave ? freq * 2 : freq * Math.pow(2, (cfg.twinCourse ?? 0) / 1200);
    if (twinFreq < 12000) {
      const tSrc = ctx.createBufferSource();
      tSrc.buffer = buildRealisticPluckBuffer(ctx, {
        freq: twinFreq,
        durSec: renderDur * 0.9,
        damping01: Math.min(1, userDamp + 0.08),
        pickPos: Math.min(0.45, cfg.pickPos * 1.15),
        brightness: cfg.brightness,
        decayBase: cfg.decayBase,
        decayKeyScale: cfg.decayKeyScale,
        vel01: velFactor * 0.85,
        buzz: cfg.buzz ? cfg.buzz * 0.6 : 0,
      });
      const tg = ctx.createGain();
      tg.gain.value = 1.45 * (cfg.twinGain ?? 0.3);
      tSrc.connect(tg); tg.connect(bus);
      tSrc.start(time); tSrc.stop(stopTime);
      stoppable.push(tSrc);
    }
  }

  if (instrumentId === 'sitar-pluck') {
    [2.0, 3.0].forEach((ratio) => {
      const sf = freq * ratio;
      if (sf > 10000) return;
      const so = ctx.createOscillator();
      so.type = 'sine';
      so.frequency.setValueAtTime(sf, time);
      const sg2 = ctx.createGain();
      sg2.gain.setValueAtTime(0.001, time);
      sg2.gain.linearRampToValueAtTime(0.065, time + 0.09);
      sg2.gain.exponentialRampToValueAtTime(0.0005, time + 1.1);
      so.connect(sg2); sg2.connect(bus);
      so.start(time); so.stop(Math.min(stopTime, time + 1.2));
      stoppable.push(so);
    });
  }

  if (instrumentId === 'electric-bass') {
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    applyPitchEnvelope(sub, freq);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.42, time);
    subG.gain.exponentialRampToValueAtTime(0.05, time + Math.max(0.22, durSec + 0.1));
    sub.connect(subG); subG.connect(bus);
    sub.start(time); sub.stop(stopTime);
    stoppable.push(sub); freqTargets.push(sub);
  }

  if (cfg.bodyTapGain > 0.01) {
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.036, cfg.bodyTapFreq, 2.8, cfg.bodyTapGain * velFactor, 'bandpass', 0.001, stoppable);
  }
  if (cfg.attackNoiseGain && cfg.attackNoiseFreq && cfg.attackNoiseDur) {
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, cfg.attackNoiseDur, cfg.attackNoiseFreq, 1.9, cfg.attackNoiseGain * velFactor, 'bandpass', 0.001, stoppable);
  }

  const out = applyBodyResonators(ctx, bus, cfg.bodyEq, time);
  return {
    handled: true,
    output: out,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: cfg.vibratoDelaySec,
    vibratoFadeSec: 0.25,
    gainTrim: 1.08,
  };
}

function buildBowedVoice(v: VoiceContext, cfg: (typeof BOWED_CONFIGS)[string]): AcousticBuildResult {
  const { ctx, pinkNoise, bus, freq, time, holdEnd, stopTime, att, rel, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const wave = makeBowedStringWave(ctx, cfg.bright * (0.85 + velFactor * 0.28));
  const norm = 1 / Math.sqrt(cfg.voices * 0.72);

  for (let i = 0; i < cfg.voices; i++) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    applyPitchEnvelope(osc, freq);
    const det = cfg.voices === 1 ? 0 : ((i / (cfg.voices - 1)) * 2 - 1) * cfg.detune;
    osc.detune.setValueAtTime(det, time);
    const pan = ctx.createStereoPanner();
    pan.pan.value = cfg.voices === 1 ? 0 : ((i / (cfg.voices - 1)) * 2 - 1) * cfg.spread;
    const g = ctx.createGain();
    g.gain.value = norm;
    osc.connect(g); g.connect(pan); pan.connect(bus);
    osc.start(time); osc.stop(stopTime);
    stoppable.push(osc);
    freqTargets.push(osc);
  }

  addTransientNoiseBurst(ctx, pinkNoise, bus, time, Math.min(0.11, att + 0.03), cfg.rosinFreq, 1.8, cfg.scratchAmp * velFactor, 'bandpass', 0.012, stoppable);
  addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, cfg.rosinFreq, 2.0, cfg.rosinAmp * velFactor, att, holdEnd, rel, stoppable);

  const out = applyBodyResonators(ctx, bus, cfg.bodyEq, time);
  return {
    handled: true,
    output: out,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: cfg.vibDelay,
    vibratoFadeSec: cfg.vibFade,
    gainTrim: cfg.gainTrim ?? 1.05,
  };
}

function buildFluteFamilyVoice(v: VoiceContext, isPicc: boolean): AcousticBuildResult {
  const { ctx, pinkNoise, bus, freq, time, holdEnd, stopTime, att, rel, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(makeFluteWave(ctx, 0.2 + velFactor * 0.35));
  applyPitchEnvelope(osc, freq);
  osc.connect(bus);
  osc.start(time); osc.stop(stopTime);
  stoppable.push(osc); freqTargets.push(osc);

  const airOsc = ctx.createOscillator();
  airOsc.type = 'sine';
  applyPitchEnvelope(airOsc, Math.min(16000, freq * 2));
  const ag = ctx.createGain();
  ag.gain.setValueAtTime(0.08 * velFactor, time);
  airOsc.connect(ag); ag.connect(bus);
  airOsc.start(time); airOsc.stop(stopTime);
  stoppable.push(airOsc);

  addTransientNoiseBurst(ctx, pinkNoise, bus, time, isPicc ? 0.042 : 0.062, Math.min(9000, freq * 1.45), 2.2, (isPicc ? 0.24 : 0.3) * velFactor, 'bandpass', 0.008, stoppable);
  addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, Math.min(8200, freq * 1.2), 1.6, (isPicc ? 0.065 : 0.095) * velFactor, att, holdEnd, rel, stoppable);

  return {
    handled: true,
    output: bus,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: isPicc ? 0.14 : 0.18,
    vibratoFadeSec: 0.24,
    gainTrim: 1.08,
  };
}

const REED_EQ: Record<string, EqBand[]> = {
  'oboe': [
    { type: 'highpass', freq: 240, q: 0.7, gainDb: 0 },
    { type: 'peaking', freq: 1180, q: 3.4, gainDb: 5.5 },
    { type: 'peaking', freq: 2920, q: 3.8, gainDb: 4.2 },
  ],
  'clarinet': [
    { type: 'peaking', freq: 340, q: 1.8, gainDb: 2.5 },
    { type: 'peaking', freq: 860, q: 2.0, gainDb: -2.2 },
    { type: 'peaking', freq: 1520, q: 2.4, gainDb: 3.2 },
    { type: 'highshelf', freq: 3400, q: 0.7, gainDb: -2.5 },
  ],
  'bassoon': [
    { type: 'peaking', freq: 485, q: 3.0, gainDb: 5.0 },
    { type: 'peaking', freq: 1180, q: 3.0, gainDb: 3.8 },
    { type: 'highshelf', freq: 2600, q: 0.7, gainDb: -3.2 },
  ],
  'alto-sax': [
    { type: 'peaking', freq: 460, q: 1.8, gainDb: 2.4 },
    { type: 'peaking', freq: 1280, q: 2.6, gainDb: 4.0 },
    { type: 'peaking', freq: 2620, q: 2.2, gainDb: 2.6 },
  ],
  'tenor-sax': [
    { type: 'peaking', freq: 320, q: 1.8, gainDb: 2.8 },
    { type: 'peaking', freq: 960, q: 2.5, gainDb: 3.8 },
    { type: 'peaking', freq: 2150, q: 2.0, gainDb: 2.2 },
  ],
};

function buildReedVoice(v: VoiceContext): AcousticBuildResult {
  const { ctx, pinkNoise, bus, instrumentId, freq, time, holdEnd, stopTime, att, rel, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const wave = instrumentId === 'oboe' ? makeOboeWave(ctx)
    : instrumentId === 'clarinet' ? makeClarinetWave(ctx)
    : instrumentId === 'bassoon' ? makeBassoonWave(ctx)
    : makeSaxWave(ctx, instrumentId === 'alto-sax' ? 1.1 : 0.85);

  const osc = ctx.createOscillator();
  osc.setPeriodicWave(wave);
  if (instrumentId === 'alto-sax' || instrumentId === 'tenor-sax') {
    const scoopStart = freq * Math.pow(2, -0.28 / 12);
    osc.frequency.setValueAtTime(Math.max(20, scoopStart), time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.048);
  } else {
    applyPitchEnvelope(osc, freq);
  }
  osc.connect(bus);
  osc.start(time); osc.stop(stopTime);
  stoppable.push(osc); freqTargets.push(osc);

  const chiffFreq = instrumentId === 'bassoon' ? 780 : instrumentId === 'oboe' ? 1900 : 1450;
  addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.04, chiffFreq, 2.2, 0.12 * velFactor, 'bandpass', 0.005, stoppable);
  addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, chiffFreq * 1.1, 1.8, (instrumentId.includes('sax') ? 0.065 : 0.04) * velFactor, att, holdEnd, rel, stoppable);

  const out = applyBodyResonators(ctx, bus, REED_EQ[instrumentId], time);
  return {
    handled: true,
    output: out,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: instrumentId === 'clarinet' ? 0.24 : 0.17,
    vibratoFadeSec: 0.26,
    gainTrim: instrumentId === 'bassoon' ? 1.18 : 1.02,
  };
}

function buildBrassVoice(v: VoiceContext, cfg: (typeof BRASS_CONFIGS)[string]): AcousticBuildResult {
  const { ctx, pinkNoise, bus, patch, freq, time, stopTime, velFactor, stoppable, freqTargets, formantFilters } = v;
  const scoopStart = freq * Math.pow(2, cfg.scoopCents / 1200);

  const osc = ctx.createOscillator();
  osc.setPeriodicWave(makeBrassWave(ctx, cfg.edge * (0.8 + velFactor * 0.35)));
  osc.frequency.setValueAtTime(Math.max(20, scoopStart), time);
  osc.frequency.exponentialRampToValueAtTime(freq, time + cfg.scoopSec);
  osc.connect(bus);
  osc.start(time); osc.stop(stopTime);
  stoppable.push(osc); freqTargets.push(osc);

  const osc2 = ctx.createOscillator();
  osc2.setPeriodicWave(makeBrassWave(ctx, cfg.edge * 0.85));
  osc2.frequency.setValueAtTime(Math.max(20, scoopStart), time);
  osc2.frequency.exponentialRampToValueAtTime(freq, time + cfg.scoopSec);
  osc2.detune.setValueAtTime(3.2, time);
  const g2 = ctx.createGain();
  g2.gain.value = 0.28;
  osc2.connect(g2); g2.connect(bus);
  osc2.start(time); osc2.stop(stopTime);
  stoppable.push(osc2); freqTargets.push(osc2);

  addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.032, cfg.tongueFreq, 2.0, cfg.tongueAmp * velFactor, 'bandpass', 0.004, stoppable);
  const out = applyBodyResonators(ctx, bus, cfg.bellEq, time);

  const effCut = Math.max(200, Math.min(12000, patch.cutoff));
  const velBloom = 0.55 + velFactor * 0.72;
  return {
    handled: true,
    output: out,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: cfg.vibDelay ?? 0.24,
    vibratoFadeSec: cfg.vibFade ?? 0.28,
    customFilterBloom: {
      startHz: Math.max(120, effCut * cfg.startRatio),
      peakHz: Math.max(280, Math.min(12000, effCut * cfg.peakRatio * velBloom)),
      sustainHz: Math.max(220, Math.min(10000, effCut * (0.78 + velFactor * 0.42))),
      attackSec: cfg.bloomAttack,
      decaySec: cfg.bloomDecay,
    },
    gainTrim: cfg.gainTrim ?? 1.05,
  };
}

function buildVocalVoice(v: VoiceContext, soloVoice: (typeof SOLO_VOICE_FORMANTS)[string] | undefined): AcousticBuildResult {
  const { ctx, pinkNoise, bus, instrumentId, patch, freq, time, holdEnd, stopTime, att, rel, velFactor, applyPitchEnvelope, stoppable, freqTargets, formantFilters } = v;
  const isChoir = !soloVoice;
  const formants = soloVoice
    ? soloVoice.formants
    : patch.vowelMorph !== undefined
    ? getMorphedFormants(patch.vowelMorph / 100)
    : (VOWEL_FORMANTS_3[(patch.formantVowel as VowelType) ?? (instrumentId === 'choir-ooh' ? 'o' : 'a')] ?? VOWEL_FORMANTS_3.a);

  const glottal = makeGlottalWave(ctx);
  const vCount = isChoir ? 4 : 2;
  const detSpan = isChoir ? Math.max(8, patch.detune) : 4.5;
  const norm = 1 / Math.sqrt(vCount);
  const voiceSources: AudioNode[] = [];

  for (let i = 0; i < vCount; i++) {
    const o = ctx.createOscillator();
    o.setPeriodicWave(glottal);
    applyPitchEnvelope(o, freq);
    o.detune.setValueAtTime(((i / (vCount - 1)) * 2 - 1) * detSpan, time);
    const pan = ctx.createStereoPanner();
    pan.pan.value = isChoir ? ((i / (vCount - 1)) * 2 - 1) * 0.72 : 0;
    const g = ctx.createGain();
    g.gain.value = norm;
    o.connect(g);
    g.connect(pan);
    o.start(time);
    o.stop(stopTime);
    voiceSources.push(pan);
    stoppable.push(o);
    freqTargets.push(o);
  }

  const formantDefs: Array<[number, number, number]> = [
    [formants[0], isChoir ? 4.2 : 5.2, 1.85],
    [formants[1], isChoir ? 5.2 : 6.0, 1.25],
    [formants[2], isChoir ? 6.5 : 7.0, 0.55],
  ];
  formantDefs.forEach(([fHz, qVal, gain]) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(fHz, time);
    bp.Q.setValueAtTime(qVal, time);
    const fg = ctx.createGain();
    fg.gain.value = gain;
    voiceSources.forEach((src) => src.connect(bp));
    bp.connect(fg);
    fg.connect(bus);
    formantFilters.push(bp);
  });

  addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, formants[1] * 1.15, 1.5, (soloVoice?.breath ?? 0.08) * velFactor, att, holdEnd, rel, stoppable);
  return {
    handled: true,
    output: bus,
    stoppable,
    freqTargets,
    formantFilters,
    handlesNoise: true,
    vibratoDelaySec: soloVoice?.vibDelay ?? 0.26,
    vibratoFadeSec: soloVoice?.vibFade ?? 0.32,
    gainTrim: soloVoice?.gainTrim ?? 1.25,
  };
}

/**
 * Physical & spectral acoustic synthesis dispatch for curated instruments.
 */
export function buildAcousticVoice(inp: AcousticBuildInput): AcousticBuildResult {
  const v: VoiceContext = {
    ...inp,
    pinkNoise: getPinkNoise(inp.ctx, inp.noiseBuffer),
    bus: inp.ctx.createGain(),
    stoppable: [],
    freqTargets: [],
    formantFilters: [],
  };

  if (inp.instrumentId === 'grand-piano') return buildGrandPianoVoice(v);
  if (inp.instrumentId === 'electric-piano') return buildElectricPianoVoice(v);
  if (inp.instrumentId === 'pipe-organ' || inp.instrumentId === 'hammond-organ') {
    return buildOrganVoice(v, inp.instrumentId === 'pipe-organ');
  }

  const modalCfg = MODAL_CONFIGS[inp.instrumentId];
  if (modalCfg) return buildModalVoice(v, modalCfg);
  if (inp.instrumentId === 'kalimba') return buildKalimbaVoice(v);

  const pluckCfg = PLUCK_CONFIGS[inp.instrumentId];
  if (pluckCfg) return buildPluckVoice(v, pluckCfg);

  const bowedCfg = BOWED_CONFIGS[inp.instrumentId];
  if (bowedCfg) return buildBowedVoice(v, bowedCfg);

  if (inp.instrumentId === 'flute' || inp.instrumentId === 'piccolo') {
    return buildFluteFamilyVoice(v, inp.instrumentId === 'piccolo');
  }
  if (inp.instrumentId in REED_EQ) return buildReedVoice(v);

  const brassCfg = BRASS_CONFIGS[inp.instrumentId];
  if (brassCfg) return buildBrassVoice(v, brassCfg);

  const soloVoice = SOLO_VOICE_FORMANTS[inp.instrumentId];
  if (soloVoice || inp.instrumentId === 'choir-aah' || inp.instrumentId === 'choir-ooh') {
    return buildVocalVoice(v, soloVoice);
  }

  return { handled: false, stoppable: v.stoppable, freqTargets: v.freqTargets, formantFilters: v.formantFilters };
}
