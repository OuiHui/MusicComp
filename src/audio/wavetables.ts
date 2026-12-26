import type { Fm4OpConfig, LfoDivision, NoiseColor, VowelType, WavetableId } from '../core/types';

export const WAVETABLE_IDS: Array<{ id: WavetableId; label: string }> = [
  { id: 'vocal',   label: 'Vocal Morph' },
  { id: 'growl',   label: 'Growl Bass' },
  { id: 'glass',   label: 'Glass Bell' },
  { id: 'pwm',     label: 'PWM Sweep' },
  { id: 'organ',   label: 'Organ Morph' },
  { id: 'digital', label: 'Digital Grit' },
];

export const DEFAULT_FM4_OPS: [Fm4OpConfig, Fm4OpConfig, Fm4OpConfig, Fm4OpConfig] = [
  { ratio: 1,   level: 1.0,  decay: 0.9 },
  { ratio: 2,   level: 0.55, decay: 0.45 },
  { ratio: 3,   level: 0.35, decay: 0.28 },
  { ratio: 1,   level: 0.25, decay: 0.18 },
];

/** 3-formant frequencies [F1, F2, F3] for realistic vowel synthesis & morphing */
export const VOWEL_FORMANTS_3: Record<VowelType, [number, number, number]> = {
  a: [730, 1090, 2440],
  e: [530, 1840, 2480],
  i: [300, 2290, 3010],
  o: [570, 840,  2410],
  u: [320, 870,  2240],
};

const VOWEL_MORPH_ORDER: VowelType[] = ['a', 'e', 'i', 'o', 'u'];

export function getMorphedFormants(morph01: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, morph01));
  const scaled = clamped * (VOWEL_MORPH_ORDER.length - 1);
  const idx = Math.min(VOWEL_MORPH_ORDER.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const fA = VOWEL_FORMANTS_3[VOWEL_MORPH_ORDER[idx]];
  const fB = VOWEL_FORMANTS_3[VOWEL_MORPH_ORDER[idx + 1]];
  return [
    fA[0] + (fB[0] - fA[0]) * frac,
    fA[1] + (fB[1] - fA[1]) * frac,
    fA[2] + (fB[2] - fA[2]) * frac,
  ];
}

export function getLfoRateHz(
  rateHz: number,
  sync: boolean | undefined,
  division: LfoDivision | undefined,
  bpm: number
): number {
  if (!sync) return Math.max(0.05, Math.min(24, rateHz || 2));
  const beatsPerSec = Math.max(40, Math.min(240, bpm || 108)) / 60;
  const divBeats: Record<LfoDivision, number> = {
    '1/1':  4,
    '1/2':  2,
    '1/4':  1,
    '1/8':  0.5,
    '1/8d': 0.75,
    '1/16': 0.25,
    '1/4t': 2 / 3,
    '1/8t': 1 / 3,
  };
  const beats = divBeats[division ?? '1/4'] ?? 1;
  return Math.max(0.05, Math.min(24, beatsPerSec / beats));
}

/** Generate 4 harmonic frames (each 24 harmonics) for a given wavetable */
export function buildWavetableFrames(table: WavetableId): Array<{ real: Float32Array; imag: Float32Array }> {
  const N = 24;
  const frames: Array<{ real: Float32Array; imag: Float32Array }> = [];
  for (let f = 0; f < 4; f++) {
    const pos = f / 3; // 0..1
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    for (let h = 1; h <= N; h++) {
      let amp = 0;
      if (table === 'vocal') {
        const formants = getMorphedFormants(pos);
        const fHz = h * 180;
        const g1 = Math.exp(-Math.pow((fHz - formants[0]) / 260, 2));
        const g2 = Math.exp(-Math.pow((fHz - formants[1]) / 360, 2)) * 0.75;
        amp = (1 / Math.sqrt(h)) * (0.15 + g1 + g2);
      } else if (table === 'growl') {
        const combFreq = 2 + pos * 9;
        amp = (1 / Math.pow(h, 0.75 + (1 - pos) * 0.45)) * (0.3 + 0.7 * Math.abs(Math.sin((h * Math.PI) / combFreq)));
      } else if (table === 'glass') {
        const center = 1 + pos * 11;
        const bell = Math.exp(-Math.pow((h - center) / (1.8 + pos * 2.2), 2));
        amp = (h === 1 ? 0.65 * (1 - pos * 0.5) : 0) + bell * 0.9;
      } else if (table === 'pwm') {
        const duty = 0.5 - pos * 0.41; // 0.50 -> 0.09
        amp = Math.abs(Math.sin(Math.PI * h * duty)) / h;
      } else if (table === 'organ') {
        const bars = [1, 0.8 * pos, 0.55 * (1 - pos * 0.5), 0.7 * pos, 0.25 + 0.5 * pos, 0.4 * Math.sin(pos * Math.PI)];
        const barIdx = [1, 2, 3, 4, 6, 8].indexOf(h);
        amp = barIdx >= 0 ? Math.max(0, bars[barIdx]) : 0.04 * pos / h;
      } else {
        // digital
        const step = h % 2 === 1 ? 1 / h : (pos * 0.85) / Math.sqrt(h);
        amp = step * (1 + 0.6 * Math.cos(h * (1 + pos * 4.2)));
      }
      imag[h] = amp;
    }
    frames.push({ real, imag });
  }
  return frames;
}

const waveCache = new WeakMap<BaseAudioContext, Map<WavetableId, PeriodicWave[]>>();

export function getPeriodicWavetables(ctx: BaseAudioContext, table: WavetableId): PeriodicWave[] {
  let perCtx = waveCache.get(ctx);
  if (!perCtx) {
    perCtx = new Map();
    waveCache.set(ctx, perCtx);
  }
  let cached = perCtx.get(table);
  if (cached) return cached;
  const frames = buildWavetableFrames(table);
  cached = frames.map((fr) => ctx.createPeriodicWave(fr.real, fr.imag, { disableNormalization: false }));
  perCtx.set(table, cached);
  return cached;
}

/** West-Coast sine wavefolder waveshaper curve */
export function makeWavefoldCurve(foldPct: number): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const drive = 1 + (Math.max(0, Math.min(100, foldPct)) / 100) * 6.5;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = foldPct <= 0.5 ? x : Math.sin(x * drive * Math.PI * 0.5);
  }
  return curve;
}

/** Colored noise buffer generator ('white' | 'pink' | 'brown') */
export function createColoredNoiseBuffer(ctx: BaseAudioContext, color: NoiseColor): AudioBuffer {
  const len = Math.max(1, ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  if (color === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  } else if (color === 'brown') {
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.4;
    }
  } else {
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

/** Stepped Sample & Hold random LFO buffer */
export function createSampleHoldBuffer(ctx: BaseAudioContext, rateHz: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.floor(sr * 4));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const holdSamples = Math.max(8, Math.round(sr / Math.max(0.1, rateHz)));
  let val = 0;
  for (let i = 0; i < len; i++) {
    if (i % holdSamples === 0) val = Math.random() * 2 - 1;
    data[i] = val;
  }
  return buf;
}
