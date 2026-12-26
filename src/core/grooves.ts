import type {
  ArpConfig,
  ChannelMixer,
  FilterMode,
  LfoTarget,
  MasterBusSettings,
  SynthEngineType,
  SynthPatch,
  VowelType,
  WaveformType,
} from './types';

export function makeDefaultMixer(reverbSend = 24): ChannelMixer {
  return {
    pan: 0,
    eqHpf: 20,
    eqLow: 0,
    eqMid: 0,
    eqMidFreq: 1200,
    eqMidQ: 1.0,
    eqHigh: 0,
    reverbSend,
    delaySend: 0,
    chorusSend: 0,
    drive: 0,
    driveMode: 'soft',
    bitcrushBits: 16,
    bitcrushMix: 0,
    phaserMix: 0,
    phaserRate: 0.7,
    flangerMix: 0,
    flangerRate: 0.4,
    flangerFeedback: 45,
    tremoloDepth: 0,
    tremoloRate: 4.5,
    autoPanDepth: 0,
    autoPanRate: 1.2,
    stereoWidth: 0,
    compThreshold: -18,
    compRatio: 1,
  };
}

export function makeDefaultArp(): ArpConfig {
  return {
    mode: 'off',
    rate: '1/8',
    octaves: 1,
    gate: 80,
  };
}

export function makeDefaultMaster(): MasterBusSettings {
  return {
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    compThreshold: -14,
    compRatio: 3.5,
    reverbType: 'hall',
    reverbDecay: 1.6,
    reverbPreDelay: 16,
    reverbDamping: 0.85,
    reverbReturn: 72,
    delayDivision: '1/8d',
    delayPingPong: true,
    delayFeedback: 36,
    delayTone: 3400,
    delayReturn: 42,
    limiterCeiling: -1,
    sidechainRelease: 0.22,
  };
}

/**
 * Bjorklund / Euclidean rhythm distributor: spreads `hits` pulses as evenly as possible
 * across `steps` slots, rotated by `rotation` slots. Returns array of 0-based active step indices.
 */
export function generateEuclideanPattern(hits: number, steps = 16, rotation = 0): number[] {
  const n = Math.max(1, Math.min(32, Math.round(steps)));
  const k = Math.max(0, Math.min(n, Math.round(hits)));
  if (k === 0) return [];
  if (k === n) return Array.from({ length: n }, (_, i) => i);

  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || Math.floor((i * k) / n) > Math.floor(((i - 1) * k) / n)) {
      raw.push(i);
    }
  }
  const rot = ((Math.round(rotation) % n) + n) % n;
  return raw.map((idx) => (idx + rot) % n).sort((a, b) => a - b);
}

/**
 * Musically tasteful randomized synth patch generator for Sound Lab "Surprise Me".
 */
export function generateRandomSynthPatch(
  preferredEngine?: SynthEngineType,
  seedRand: () => number = Math.random
): SynthPatch {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(seedRand() * arr.length) % arr.length];
  const between = (min: number, max: number) => min + seedRand() * (max - min);

  const engines: SynthEngineType[] = ['analog', 'wavetable', 'fm4', 'fm', 'additive', 'pluck', 'formant', 'pad'];
  const engine = preferredEngine ?? pick(engines);
  const waves: WaveformType[] = ['sine', 'triangle', 'sawtooth', 'square'];
  const filterTypes: FilterMode[] = ['lowpass', 'lowpass', 'lowpass', 'bandpass', 'highpass'];
  const lfoTargets: LfoTarget[] = ['filter', 'pitch', 'amp', 'pan', 'wtPos', 'pwm', 'vowel'];
  const vowels: VowelType[] = ['a', 'e', 'i', 'o', 'u'];
  const fmRatios = [0.5, 1, 1.5, 2, 3, 4, 5, 7];
  const wtTables = ['vocal', 'glass', 'growl', 'pwm', 'organ', 'digital'] as const;
  const fm4Algs = ['serial', 'stack2x2', 'branched', 'parallel'] as const;
  const lfoWaves = ['sine', 'triangle', 'sawtooth', 'square', 'sh'] as const;
  const lfoDivs = ['1/2', '1/4', '1/8', '1/8d', '1/16'] as const;
  const noiseColors = ['white', 'pink', 'brown'] as const;

  const isPad = engine === 'pad' || engine === 'formant' || (engine === 'wavetable' && seedRand() > 0.5) || (engine === 'additive' && seedRand() > 0.5);
  const att = +(isPad ? between(0.08, 0.55) : between(0.005, 0.06)).toFixed(3);
  const dec = +between(0.14, isPad ? 1.1 : 0.65).toFixed(2);
  const sus = +(isPad ? between(0.55, 0.92) : between(0.12, 0.65)).toFixed(2);
  const rel = +(isPad ? between(0.45, 1.45) : between(0.14, 0.6)).toFixed(2);
  const cutoff = Math.round(between(650, 7800));
  const detune = Math.round(between(2, engine === 'pad' ? 28 : 16));
  const lfoDepth = Math.round(seedRand() > 0.25 ? between(6, 48) : 0);
  const space = Math.round(between(12, isPad ? 72 : 48));

  const brightness = Math.round(Math.max(0, Math.min(100, (Math.log(Math.max(200, cutoff) / 200) / Math.log(55)) * 100)));
  const tightness = Math.round(Math.max(0, Math.min(100, ((0.24 - Math.min(0.24, att)) / 0.23) * 100)));
  const warmth = Math.round(Math.max(0, Math.min(100, (detune / 26) * 100)));

  return {
    engine,
    wave: pick(waves),
    wave2: pick(waves),
    o2Mix: +between(0.25, 0.85).toFixed(2),
    o2Semitones: seedRand() > 0.6 ? pick([-12, 7, 12]) : 0,
    unisonVoices: engine === 'pad' ? pick([3, 4, 5]) : pick([1, 2, 3, 4]),
    unisonSpread: Math.round(between(15, 92)),
    pulseWidth: +between(0.15, 0.85).toFixed(2),
    subMix: +((seedRand() > 0.55 ? between(0.15, 0.5) : 0).toFixed(2)),
    detune,
    glide: +((seedRand() > 0.7 ? between(0.03, 0.14) : 0).toFixed(2)),
    voiceMode: seedRand() > 0.75 ? 'mono' : 'poly',
    velSens: 85,
    filterType: pick(filterTypes),
    filterSlope: seedRand() > 0.5 ? 24 : 12,
    cutoff,
    res: +between(0.8, 5.5).toFixed(1),
    filterEnvAmt: +(seedRand() > 0.35 ? between(-2.2, 2.8) : 0).toFixed(2),
    filterEnvDec: +between(0.12, 0.7).toFixed(2),
    pitchEnvAmt: seedRand() > 0.82 ? pick([-12, 7, 12]) : 0,
    pitchEnvDec: 0.04,
    att,
    dec,
    sus,
    rel,
    lfoWave: pick([...lfoWaves]),
    lfoTarget: pick(lfoTargets),
    lfoRate: +between(0.6, 7.5).toFixed(1),
    lfoDepth,
    lfoSync: seedRand() > 0.5,
    lfoDivision: pick([...lfoDivs]),
    fmRatio: pick(fmRatios),
    fmDepth: Math.round(between(80, 680)),
    fmDecay: +between(0.15, 1.1).toFixed(2),
    fm4Algorithm: pick([...fm4Algs]),
    fm4Feedback: +between(0, 0.5).toFixed(2),
    fm4Ops: [
      { ratio: 1, level: 1, decay: +between(0.4, 1.4).toFixed(2) },
      { ratio: pick([0.5, 1, 2, 3]), level: +between(0.2, 0.85).toFixed(2), decay: +between(0.1, 0.8).toFixed(2) },
      { ratio: pick([1, 2, 3, 4]), level: +between(0.15, 0.75).toFixed(2), decay: +between(0.08, 0.7).toFixed(2) },
      { ratio: pick([1, 2, 3, 5, 7]), level: +between(0.1, 0.65).toFixed(2), decay: +between(0.06, 0.5).toFixed(2) },
    ],
    wtTable: pick([...wtTables]),
    wtPosition: +between(0, 1).toFixed(2),
    wavefold: Math.round(seedRand() > 0.7 ? between(20, 78) : 0),
    ringModMix: Math.round(seedRand() > 0.82 ? between(25, 75) : 0),
    ringModRatio: pick([1.5, 2, 2.5, 3, 3.5, 5]),
    drawbars: [
      +between(0.5, 1).toFixed(2),
      +between(0.1, 0.9).toFixed(2),
      +between(0, 0.7).toFixed(2),
      +between(0, 0.6).toFixed(2),
      +between(0, 0.45).toFixed(2),
      +between(0, 0.35).toFixed(2),
    ],
    pluckDamping: +between(0.25, 0.85).toFixed(2),
    formantVowel: pick(vowels),
    vowelMorph: Math.round(between(0, 100)),
    noiseAmount: +(seedRand() > 0.6 ? between(0.04, 0.18) : 0).toFixed(2),
    noiseColor: pick([...noiseColors]),
    noiseContinuous: seedRand() > 0.65,
    drive: Math.round(seedRand() > 0.65 ? between(8, 35) : 0),
    drivePosition: seedRand() > 0.5 ? 'pre' : 'post',
    chorus: Math.round(seedRand() > 0.5 ? between(12, 55) : 0),
    delaySend: Math.round(seedRand() > 0.45 ? between(10, 42) : 0),
    macros: { brightness, tightness, warmth, motion: lfoDepth, space },
  };
}
