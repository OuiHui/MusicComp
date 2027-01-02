import type { SynthPatch } from '../core/types';

export interface EqBand {
  type: BiquadFilterType;
  freq: number;
  q: number;
  gainDb: number;
}

export interface PluckConfig {
  pickPos: number;       // 0.06..0.5 fraction along string length (comb filter)
  damping: number;       // 0..1 brightness retention (higher = brighter)
  brightness: number;    // 0.15..1.0 excitation lowpass brightness
  decayBase: number;     // base feedback factor offset (e.g. 0.992..0.9985)
  decayKeyScale: number; // how much faster high notes decay (0..1)
  bodyTapGain: number;   // wooden body knock gain at onset
  bodyTapFreq: number;   // Hz of body knock
  buzz?: number;         // 0..1 jawari nonlinear bridge buzz (sitar)
  twinCourse?: number;   // cents detune for doubled course (steel guitar / harpsichord)
  twinOctave?: boolean;  // 8' + 4' choir (harpsichord)
  twinGain?: number;
  bodyEq: EqBand[];
  attackNoiseGain?: number;
  attackNoiseFreq?: number;
  attackNoiseDur?: number;
  vibratoDelaySec?: number;
}

export interface ModalPartial {
  ratio: number;
  amp: number;
  decayMult: number; // relative to main decay
  detuneCents?: number;
}

export interface AcousticBuildResult {
  handled: boolean;
  /** Output node to feed into the caller's filter/envelope chain (or directly to env if skipDefaultFilter) */
  output?: AudioNode;
  stoppable: Array<{ stop: (t: number) => void }>;
  freqTargets: OscillatorNode[];
  formantFilters: BiquadFilterNode[];
  /** Recommended vibrato onset delay & fade (seconds) so pitch LFO blooms naturally */
  vibratoDelaySec?: number;
  vibratoFadeSec?: number;
  /** Optional override for voice-level filter envelope bloom (brass/reeds) */
  customFilterBloom?: {
    startHz: number;
    peakHz: number;
    sustainHz: number;
    attackSec: number;
    decaySec: number;
  };
  /** Optional extra attenuation/boost factor for consistent perceived loudness */
  gainTrim?: number;
  /** Optional dual-stage decay curve hint (e.g. piano hammer drop into warm ring) */
  pianoDecay?: {
    fastDecaySec: number;
    midLevel: number;
    slowDecaySec: number;
  };
  /** If true, the model already applied its own voice-specific noise/breath/hammer excitation */
  handlesNoise?: boolean;
}

export interface AcousticBuildInput {
  ctx: BaseAudioContext;
  noiseBuffer: AudioBuffer | null;
  instrumentId: string;
  patch: SynthPatch;
  midi: number;
  freq: number;
  time: number;
  durSec: number;
  holdEnd: number;
  stopTime: number;
  att: number;
  rel: number;
  velFactor: number;
  applyPitchEnvelope: (osc: OscillatorNode, targetFreq: number) => void;
}

export const PLUCK_CONFIGS: Record<string, PluckConfig> = {
  'nylon-guitar': {
    pickPos: 0.21, damping: 0.44, brightness: 0.48, decayBase: 0.9958, decayKeyScale: 0.48,
    bodyTapGain: 0.12, bodyTapFreq: 185,
    bodyEq: [
      { type: 'peaking', freq: 102, q: 3.0, gainDb: 3.8 },
      { type: 'peaking', freq: 205, q: 2.6, gainDb: 2.8 },
      { type: 'peaking', freq: 480, q: 1.8, gainDb: -2.5 },
      { type: 'peaking', freq: 1150, q: 1.4, gainDb: 1.8 },
      { type: 'highshelf', freq: 3800, q: 0.7, gainDb: -3.5 },
    ],
    attackNoiseGain: 0.055, attackNoiseFreq: 1800, attackNoiseDur: 0.022,
  },
  'steel-guitar': {
    pickPos: 0.13, damping: 0.68, brightness: 0.84, decayBase: 0.9968, decayKeyScale: 0.42,
    twinCourse: 2.2, twinGain: 0.28,
    bodyTapGain: 0.14, bodyTapFreq: 210,
    bodyEq: [
      { type: 'peaking', freq: 98, q: 2.8, gainDb: 3.2 },
      { type: 'peaking', freq: 195, q: 2.4, gainDb: 2.4 },
      { type: 'peaking', freq: 430, q: 1.9, gainDb: -3.0 },
      { type: 'peaking', freq: 2800, q: 1.4, gainDb: 3.2 },
      { type: 'peaking', freq: 5200, q: 1.2, gainDb: 1.8 },
    ],
    attackNoiseGain: 0.09, attackNoiseFreq: 3800, attackNoiseDur: 0.018,
  },
  'electric-guitar': {
    pickPos: 0.19, damping: 0.62, brightness: 0.66, decayBase: 0.9974, decayKeyScale: 0.28,
    bodyTapGain: 0.06, bodyTapFreq: 260,
    bodyEq: [
      { type: 'peaking', freq: 280, q: 1.2, gainDb: 2.5 },
      { type: 'peaking', freq: 1850, q: 1.3, gainDb: 3.2 },
      { type: 'lowpass', freq: 4900, q: 0.8, gainDb: 0 },
    ],
    attackNoiseGain: 0.06, attackNoiseFreq: 2900, attackNoiseDur: 0.014,
    vibratoDelaySec: 0.22,
  },
  'electric-bass': {
    pickPos: 0.26, damping: 0.42, brightness: 0.45, decayBase: 0.9964, decayKeyScale: 0.45,
    bodyTapGain: 0.16, bodyTapFreq: 130,
    bodyEq: [
      { type: 'peaking', freq: 88, q: 1.6, gainDb: 4.0 },
      { type: 'peaking', freq: 260, q: 1.4, gainDb: 2.2 },
      { type: 'peaking', freq: 720, q: 1.6, gainDb: 1.6 },
      { type: 'peaking', freq: 1650, q: 1.8, gainDb: 1.5 },
      { type: 'lowpass', freq: 2600, q: 0.7, gainDb: 0 },
    ],
    attackNoiseGain: 0.05, attackNoiseFreq: 1450, attackNoiseDur: 0.02,
  },
  'concert-harp': {
    pickPos: 0.41, damping: 0.56, brightness: 0.58, decayBase: 0.9978, decayKeyScale: 0.42,
    bodyTapGain: 0.05, bodyTapFreq: 170,
    bodyEq: [
      { type: 'peaking', freq: 160, q: 1.8, gainDb: 3.0 },
      { type: 'peaking', freq: 380, q: 1.6, gainDb: 2.2 },
      { type: 'peaking', freq: 1250, q: 1.4, gainDb: 1.6 },
      { type: 'highshelf', freq: 4800, q: 0.7, gainDb: -1.8 },
    ],
    attackNoiseGain: 0.035, attackNoiseFreq: 2100, attackNoiseDur: 0.018,
  },
  'harpsichord': {
    pickPos: 0.09, damping: 0.88, brightness: 0.96, decayBase: 0.9964, decayKeyScale: 0.44,
    twinOctave: true, twinGain: 0.48,
    bodyTapGain: 0.14, bodyTapFreq: 380,
    bodyEq: [
      { type: 'highpass', freq: 115, q: 0.7, gainDb: 0 },
      { type: 'peaking', freq: 290, q: 1.8, gainDb: 2.2 },
      { type: 'peaking', freq: 1950, q: 1.4, gainDb: 4.0 },
      { type: 'peaking', freq: 4400, q: 1.2, gainDb: 2.8 },
    ],
    attackNoiseGain: 0.13, attackNoiseFreq: 4800, attackNoiseDur: 0.014,
  },
  'pizzicato': {
    pickPos: 0.18, damping: 0.36, brightness: 0.56, decayBase: 0.9918, decayKeyScale: 0.62,
    bodyTapGain: 0.22, bodyTapFreq: 270,
    bodyEq: [
      { type: 'peaking', freq: 265, q: 3.2, gainDb: 4.5 },
      { type: 'peaking', freq: 520, q: 2.4, gainDb: 2.8 },
      { type: 'peaking', freq: 1950, q: 1.6, gainDb: 1.5 },
      { type: 'highshelf', freq: 3600, q: 0.7, gainDb: -4.0 },
    ],
    attackNoiseGain: 0.08, attackNoiseFreq: 1650, attackNoiseDur: 0.018,
  },
  'koto': {
    pickPos: 0.11, damping: 0.78, brightness: 0.88, decayBase: 0.997, decayKeyScale: 0.4,
    bodyTapGain: 0.18, bodyTapFreq: 310,
    bodyEq: [
      { type: 'peaking', freq: 220, q: 2.2, gainDb: 3.2 },
      { type: 'peaking', freq: 1320, q: 2.0, gainDb: 3.8 },
      { type: 'peaking', freq: 3500, q: 1.6, gainDb: 2.8 },
    ],
    attackNoiseGain: 0.12, attackNoiseFreq: 4200, attackNoiseDur: 0.018,
  },
  'sitar-pluck': {
    pickPos: 0.08, damping: 0.86, brightness: 0.94, decayBase: 0.9976, decayKeyScale: 0.26,
    buzz: 0.72, twinCourse: 3.5, twinGain: 0.34,
    bodyTapGain: 0.12, bodyTapFreq: 210,
    bodyEq: [
      { type: 'peaking', freq: 180, q: 2.4, gainDb: 3.2 },
      { type: 'peaking', freq: 980, q: 2.4, gainDb: 4.5 },
      { type: 'peaking', freq: 2450, q: 2.0, gainDb: 5.0 },
      { type: 'peaking', freq: 4900, q: 1.5, gainDb: 2.5 },
    ],
    attackNoiseGain: 0.09, attackNoiseFreq: 4600, attackNoiseDur: 0.022,
  },
};

export const MODAL_CONFIGS: Record<string, {
  partials: ModalPartial[];
  baseDecaySec: number;
  decayKeyScale: number;
  malletFreq: number;
  malletDur: number;
  malletGain: number;
  bodyEq: EqBand[];
  gainTrim?: number;
}> = {
  'celesta': {
    partials: [
      { ratio: 1.0, amp: 1.0, decayMult: 1.0 },
      { ratio: 2.0, amp: 0.28, decayMult: 0.72 },
      { ratio: 3.01, amp: 0.14, decayMult: 0.45 },
      { ratio: 4.08, amp: 0.18, decayMult: 0.28 },
      { ratio: 6.22, amp: 0.06, decayMult: 0.14 },
    ],
    baseDecaySec: 1.15, decayKeyScale: 0.45,
    malletFreq: 2400, malletDur: 0.022, malletGain: 0.08,
    bodyEq: [{ type: 'peaking', freq: 2200, q: 1.2, gainDb: 2.5 }],
    gainTrim: 0.9,
  },
  'vibraphone': {
    partials: [
      { ratio: 1.0, amp: 1.0, decayMult: 1.0 },
      { ratio: 2.0, amp: 0.06, decayMult: 0.45 },
      { ratio: 4.0, amp: 0.28, decayMult: 0.34, detuneCents: 1.5 },
      { ratio: 10.0, amp: 0.07, decayMult: 0.12 },
    ],
    baseDecaySec: 1.55, decayKeyScale: 0.35,
    malletFreq: 1350, malletDur: 0.028, malletGain: 0.06,
    bodyEq: [{ type: 'peaking', freq: 520, q: 1.2, gainDb: 1.8 }],
    gainTrim: 0.95,
  },
  'marimba': {
    partials: [
      { ratio: 1.0, amp: 1.0, decayMult: 1.0 },
      { ratio: 3.98, amp: 0.44, decayMult: 0.28 },
      { ratio: 9.2, amp: 0.12, decayMult: 0.09 },
    ],
    baseDecaySec: 0.46, decayKeyScale: 0.55,
    malletFreq: 920, malletDur: 0.02, malletGain: 0.22,
    bodyEq: [
      { type: 'peaking', freq: 340, q: 1.5, gainDb: 3.2 },
      { type: 'lowpass', freq: 3200, q: 0.7, gainDb: 0 },
    ],
    gainTrim: 1.15,
  },
  'tubular-bells': {
    partials: [
      { ratio: 1.0, amp: 0.65, decayMult: 1.0 },
      { ratio: 2.0, amp: 0.85, decayMult: 0.85, detuneCents: -2 },
      { ratio: 2.76, amp: 0.52, decayMult: 0.65 },
      { ratio: 4.07, amp: 0.38, decayMult: 0.48 },
      { ratio: 5.40, amp: 0.22, decayMult: 0.34 },
      { ratio: 6.72, amp: 0.14, decayMult: 0.22 },
    ],
    baseDecaySec: 2.8, decayKeyScale: 0.28,
    malletFreq: 3200, malletDur: 0.024, malletGain: 0.12,
    bodyEq: [{ type: 'peaking', freq: 1800, q: 1.2, gainDb: 2.5 }],
    gainTrim: 0.82,
  },
  'steel-drum': {
    partials: [
      { ratio: 1.0, amp: 1.0, decayMult: 1.0 },
      { ratio: 1.0, amp: 0.28, decayMult: 0.9, detuneCents: 6 },
      { ratio: 2.0, amp: 0.56, decayMult: 0.65 },
      { ratio: 2.98, amp: 0.28, decayMult: 0.36 },
      { ratio: 4.02, amp: 0.1, decayMult: 0.2 },
    ],
    baseDecaySec: 0.62, decayKeyScale: 0.38,
    malletFreq: 1650, malletDur: 0.022, malletGain: 0.14,
    bodyEq: [{ type: 'peaking', freq: 1400, q: 1.4, gainDb: 2.8 }],
    gainTrim: 1.0,
  },
};

export const BOWED_CONFIGS: Record<string, {
  voices: number;
  detune: number;
  spread: number;
  bright: number;
  bodyEq: EqBand[];
  rosinAmp: number;
  rosinFreq: number;
  scratchAmp: number;
  vibDelay: number;
  vibFade: number;
  gainTrim?: number;
}> = {
  'violin': {
    voices: 2, detune: 3.5, spread: 0.12, bright: 1.15,
    bodyEq: [
      { type: 'peaking', freq: 280, q: 4.0, gainDb: 4.2 },
      { type: 'peaking', freq: 520, q: 4.5, gainDb: 3.4 },
      { type: 'peaking', freq: 1180, q: 2.0, gainDb: -2.0 },
      { type: 'peaking', freq: 2550, q: 1.6, gainDb: 4.0 },
      { type: 'peaking', freq: 4400, q: 1.8, gainDb: -2.2 },
    ],
    rosinAmp: 0.055, rosinFreq: 2800, scratchAmp: 0.11, vibDelay: 0.16, vibFade: 0.24, gainTrim: 1.1,
  },
  'viola': {
    voices: 2, detune: 3.8, spread: 0.14, bright: 0.9,
    bodyEq: [
      { type: 'peaking', freq: 225, q: 4.0, gainDb: 4.4 },
      { type: 'peaking', freq: 420, q: 4.2, gainDb: 3.2 },
      { type: 'peaking', freq: 1680, q: 2.0, gainDb: 3.5 },
      { type: 'highshelf', freq: 3800, q: 0.7, gainDb: -2.5 },
    ],
    rosinAmp: 0.055, rosinFreq: 2100, scratchAmp: 0.1, vibDelay: 0.18, vibFade: 0.26, gainTrim: 1.15,
  },
  'cello': {
    voices: 2, detune: 3.2, spread: 0.15, bright: 0.85,
    bodyEq: [
      { type: 'peaking', freq: 98, q: 3.8, gainDb: 4.5 },
      { type: 'peaking', freq: 210, q: 4.2, gainDb: 3.6 },
      { type: 'peaking', freq: 920, q: 2.2, gainDb: 3.2 },
      { type: 'peaking', freq: 2050, q: 1.6, gainDb: 2.2 },
    ],
    rosinAmp: 0.05, rosinFreq: 1450, scratchAmp: 0.1, vibDelay: 0.2, vibFade: 0.28, gainTrim: 1.18,
  },
  'contrabass': {
    voices: 2, detune: 2.8, spread: 0.1, bright: 0.65,
    bodyEq: [
      { type: 'peaking', freq: 62, q: 3.5, gainDb: 4.5 },
      { type: 'peaking', freq: 145, q: 3.6, gainDb: 3.4 },
      { type: 'peaking', freq: 510, q: 2.0, gainDb: 2.6 },
      { type: 'lowpass', freq: 1850, q: 0.7, gainDb: 0 },
    ],
    rosinAmp: 0.04, rosinFreq: 850, scratchAmp: 0.08, vibDelay: 0.24, vibFade: 0.3, gainTrim: 1.25,
  },
  'string-ensemble': {
    voices: 5, detune: 14, spread: 0.85, bright: 0.96,
    bodyEq: [
      { type: 'peaking', freq: 180, q: 1.5, gainDb: 2.8 },
      { type: 'peaking', freq: 520, q: 1.8, gainDb: 1.8 },
      { type: 'peaking', freq: 2350, q: 1.4, gainDb: 2.8 },
      { type: 'highshelf', freq: 4800, q: 0.7, gainDb: -2.0 },
    ],
    rosinAmp: 0.045, rosinFreq: 2200, scratchAmp: 0.06, vibDelay: 0.22, vibFade: 0.34, gainTrim: 0.95,
  },
};

export const BRASS_CONFIGS: Record<string, {
  edge: number;
  startRatio: number;
  peakRatio: number;
  bloomAttack: number;
  bloomDecay: number;
  scoopCents: number;
  scoopSec: number;
  bellEq: EqBand[];
  tongueAmp: number;
  tongueFreq: number;
  vibDelay?: number;
  vibFade?: number;
  gainTrim?: number;
}> = {
  'trumpet': {
    edge: 1.2, startRatio: 0.35, peakRatio: 2.35, bloomAttack: 0.042, bloomDecay: 0.26,
    scoopCents: -24, scoopSec: 0.026,
    bellEq: [
      { type: 'highpass', freq: 210, q: 0.7, gainDb: 0 },
      { type: 'peaking', freq: 1220, q: 1.8, gainDb: 3.4 },
      { type: 'peaking', freq: 2650, q: 1.6, gainDb: 4.2 },
    ],
    tongueAmp: 0.11, tongueFreq: 2400, vibDelay: 0.22, vibFade: 0.25, gainTrim: 1.05,
  },
  'french-horn': {
    edge: 0.82, startRatio: 0.28, peakRatio: 1.85, bloomAttack: 0.095, bloomDecay: 0.38,
    scoopCents: -20, scoopSec: 0.04,
    bellEq: [
      { type: 'peaking', freq: 380, q: 1.8, gainDb: 3.8 },
      { type: 'peaking', freq: 940, q: 1.8, gainDb: 2.6 },
      { type: 'highshelf', freq: 2300, q: 0.7, gainDb: -3.6 },
    ],
    tongueAmp: 0.055, tongueFreq: 1150, vibDelay: 0.28, vibFade: 0.3, gainTrim: 1.15,
  },
  'trombone': {
    edge: 1.08, startRatio: 0.32, peakRatio: 2.2, bloomAttack: 0.06, bloomDecay: 0.32,
    scoopCents: -28, scoopSec: 0.036,
    bellEq: [
      { type: 'peaking', freq: 440, q: 1.8, gainDb: 2.8 },
      { type: 'peaking', freq: 1160, q: 1.8, gainDb: 3.5 },
      { type: 'peaking', freq: 2250, q: 1.5, gainDb: 2.4 },
    ],
    tongueAmp: 0.08, tongueFreq: 1550, gainTrim: 1.15,
  },
  'euphonium': {
    edge: 0.78, startRatio: 0.32, peakRatio: 1.75, bloomAttack: 0.068, bloomDecay: 0.34,
    scoopCents: -18, scoopSec: 0.035,
    bellEq: [
      { type: 'peaking', freq: 310, q: 1.6, gainDb: 3.2 },
      { type: 'peaking', freq: 780, q: 1.8, gainDb: 2.2 },
      { type: 'highshelf', freq: 2100, q: 0.7, gainDb: -2.8 },
    ],
    tongueAmp: 0.055, tongueFreq: 1050, vibDelay: 0.24, vibFade: 0.28, gainTrim: 1.2,
  },
  'tuba': {
    edge: 0.75, startRatio: 0.3, peakRatio: 1.9, bloomAttack: 0.072, bloomDecay: 0.35,
    scoopCents: -22, scoopSec: 0.042,
    bellEq: [
      { type: 'peaking', freq: 130, q: 1.8, gainDb: 4.0 },
      { type: 'peaking', freq: 340, q: 1.8, gainDb: 2.8 },
      { type: 'lowpass', freq: 1400, q: 0.7, gainDb: 0 },
    ],
    tongueAmp: 0.05, tongueFreq: 560, gainTrim: 1.28,
  },
};

export const SOLO_VOICE_FORMANTS: Record<string, { formants: [number, number, number]; vibDelay: number; vibFade: number; breath: number; gainTrim: number }> = {
  'soprano-voice': { formants: [780, 1280, 2950], vibDelay: 0.16, vibFade: 0.24, breath: 0.07, gainTrim: 1.05 },
  'alto-voice':    { formants: [690, 1120, 2650], vibDelay: 0.18, vibFade: 0.26, breath: 0.065, gainTrim: 1.1 },
  'tenor-voice':   { formants: [600, 1020, 2450], vibDelay: 0.19, vibFade: 0.28, breath: 0.055, gainTrim: 1.15 },
  'bass-voice':    { formants: [480, 880, 2250],  vibDelay: 0.22, vibFade: 0.3,  breath: 0.045, gainTrim: 1.25 },
};

export const DEFAULT_ACOUSTIC_ENGINES: Record<string, string> = {
  'grand-piano': 'analog',
  'electric-piano': 'analog',
  'harpsichord': 'pluck',
  'pipe-organ': 'additive',
  'hammond-organ': 'additive',
  'celesta': 'analog',
  'vibraphone': 'analog',
  'marimba': 'analog',
  'tubular-bells': 'fm',
  'nylon-guitar': 'pluck',
  'steel-guitar': 'pluck',
  'electric-guitar': 'pluck',
  'electric-bass': 'pluck',
  'concert-harp': 'pluck',
  'pizzicato': 'pluck',
  'koto': 'pluck',
  'sitar-pluck': 'pluck',
  'kalimba': 'pluck',
  'steel-drum': 'fm',
  'violin': 'analog',
  'viola': 'analog',
  'cello': 'analog',
  'contrabass': 'analog',
  'string-ensemble': 'analog',
  'piccolo': 'analog',
  'flute': 'analog',
  'oboe': 'analog',
  'clarinet': 'analog',
  'bassoon': 'analog',
  'alto-sax': 'analog',
  'tenor-sax': 'analog',
  'trumpet': 'analog',
  'french-horn': 'analog',
  'trombone': 'analog',
  'euphonium': 'analog',
  'tuba': 'analog',
  'soprano-voice': 'formant',
  'alto-voice': 'formant',
  'tenor-voice': 'formant',
  'bass-voice': 'formant',
  'choir-aah': 'formant',
  'choir-ooh': 'formant',
  // Expanded Orchestra & Jazz Band catalog
  'bright-piano': 'analog',
  'honky-tonk': 'analog',
  'wurlitzer-ep': 'analog',
  'clavinet': 'pluck',
  'accordion': 'analog',
  'glockenspiel': 'fm',
  'xylophone': 'analog',
  'timpani': 'analog',
  'jazz-guitar': 'pluck',
  'upright-bass': 'pluck',
  'fretless-bass': 'pluck',
  'slap-bass': 'pluck',
  'banjo': 'pluck',
  'tremolo-strings': 'analog',
  'slow-strings': 'analog',
  'alto-flute': 'analog',
  'english-horn': 'analog',
  'bass-clarinet': 'analog',
  'contrabassoon': 'analog',
  'soprano-sax': 'analog',
  'baritone-sax': 'analog',
  'muted-trumpet': 'analog',
  'flugelhorn': 'analog',
  'bass-trombone': 'analog',
  'brass-section': 'analog',
};

export function isAcousticModelActive(instrumentId: string | undefined, patchEngine: string | undefined): boolean {
  if (!instrumentId) return false;
  const expected = DEFAULT_ACOUSTIC_ENGINES[instrumentId];
  if (!expected) return false;
  const actual = patchEngine ?? 'analog';
  return actual === expected || actual === 'analog';
}

export function isDefaultInstrumentEngine(instrumentId: string | undefined, patchEngine: string | undefined): boolean {
  return isAcousticModelActive(instrumentId, patchEngine);
}
