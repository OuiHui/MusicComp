import type { SynthPatch, VowelType } from '../core/types';
import { VOWEL_FORMANTS_3, createColoredNoiseBuffer, getMorphedFormants } from './wavetables';

/**
 * Acoustic & physical synthesis models for making each curated instrument
 * sound unmistakably closer to its real counterpart using pure Web Audio API.
 * Works identically in both live AudioContext and OfflineAudioContext WAV export.
 */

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

// =========================================================================
// Cached Harmonic PeriodicWaves
// =========================================================================

const harmonicWaveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();

function getCachedPeriodicWave(
  ctx: BaseAudioContext,
  key: string,
  build: () => { real: Float32Array; imag: Float32Array }
): PeriodicWave {
  let map = harmonicWaveCache.get(ctx);
  if (!map) {
    map = new Map();
    harmonicWaveCache.set(ctx, map);
  }
  let wave = map.get(key);
  if (!wave) {
    const { real, imag } = build();
    wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    map.set(key, wave);
  }
  return wave;
}

function makeHarmonicAmpsWave(ctx: BaseAudioContext, key: string, amps: number[], phaseMode: 'sine' | 'spread' = 'sine'): PeriodicWave {
  return getCachedPeriodicWave(ctx, key, () => {
    const real = new Float32Array(amps.length + 1);
    const imag = new Float32Array(amps.length + 1);
    for (let i = 0; i < amps.length; i++) {
      const a = amps[i];
      if (phaseMode === 'spread') {
        // Gentle fixed phase dispersion reduces harsh digital cresting (sounds warmer/more acoustic)
        const ph = (i * i * 0.71) % (Math.PI * 2);
        real[i + 1] = a * Math.cos(ph);
        imag[i + 1] = a * Math.sin(ph);
      } else {
        imag[i + 1] = a;
      }
    }
    return { real, imag };
  });
}

function makeGlottalWave(ctx: BaseAudioContext): PeriodicWave {
  // LF-inspired glottal pulse: warmer and more breathy than a raw sawtooth
  return getCachedPeriodicWave(ctx, 'glottal-v1', () => {
    const N = 28;
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    for (let h = 1; h <= N; h++) {
      imag[h] = 1 / Math.pow(h, 1.18) * (h <= 2 ? 1.1 : 1.0);
    }
    return { real, imag };
  });
}

function makeBowedStringWave(ctx: BaseAudioContext, bright = 1.0): PeriodicWave {
  // Helmholtz slip-stick bow motion: rich odd+even harmonics with natural corner rounding
  return makeHarmonicAmpsWave(
    ctx,
    `bowed-${bright.toFixed(2)}`,
    Array.from({ length: 24 }, (_, idx) => {
      const h = idx + 1;
      const roll = Math.exp(-h / (11 * bright));
      return (1 / Math.pow(h, 0.92)) * roll;
    }),
    'spread'
  );
}

function makeFluteWave(ctx: BaseAudioContext, airiness = 0.25): PeriodicWave {
  // Hollow air-column: strong fundamental, gentle 2nd & 3rd harmonics, tiny 4th
  return makeHarmonicAmpsWave(ctx, `flute-${airiness.toFixed(2)}`, [
    1.0,
    0.22 + airiness * 0.25,
    0.08 + airiness * 0.14,
    0.03 + airiness * 0.05,
    0.015,
  ]);
}

function makeOboeWave(ctx: BaseAudioContext): PeriodicWave {
  // Conical double-reed: ALL harmonics, attenuated fundamental, boosted 2nd-7th nasal cluster
  return makeHarmonicAmpsWave(
    ctx,
    'oboe-v1',
    [0.42, 0.95, 1.0, 0.88, 0.72, 0.52, 0.38, 0.28, 0.22, 0.18, 0.14, 0.11, 0.09, 0.07, 0.05],
    'spread'
  );
}

function makeClarinetWave(ctx: BaseAudioContext): PeriodicWave {
  // Cylindrical bore: dominant odd harmonics (1,3,5,7,9...) with subtle even warmth
  return makeHarmonicAmpsWave(
    ctx,
    'clarinet-v1',
    [1.0, 0.08, 0.62, 0.06, 0.36, 0.05, 0.22, 0.04, 0.14, 0.03, 0.09, 0.02, 0.06, 0.015, 0.04],
    'sine'
  );
}

function makeBassoonWave(ctx: BaseAudioContext): PeriodicWave {
  // Rich low double-reed: warm 2nd-5th core with woody rolloff
  return makeHarmonicAmpsWave(
    ctx,
    'bassoon-v1',
    [0.65, 1.0, 0.82, 0.62, 0.44, 0.28, 0.2, 0.15, 0.11, 0.08, 0.06, 0.04, 0.03],
    'spread'
  );
}

function makeSaxWave(ctx: BaseAudioContext, bright = 1.0): PeriodicWave {
  // Conical single-reed: balanced full series with warm reed prominence in harmonics 2-6
  return makeHarmonicAmpsWave(
    ctx,
    `sax-${bright.toFixed(2)}`,
    Array.from({ length: 18 }, (_, idx) => {
      const h = idx + 1;
      const evenScale = h % 2 === 0 ? 0.86 : 1.0;
      return (1 / Math.pow(h, 0.85)) * evenScale * (h === 1 ? 0.88 : 1.0) * Math.exp(-h / (12 * bright));
    }),
    'spread'
  );
}

function makeBrassWave(ctx: BaseAudioContext, edge = 1.0): PeriodicWave {
  // Lip-reed horn wave: punchy core + bright upper harmonics shaped by dynamic filter bloom
  return makeHarmonicAmpsWave(
    ctx,
    `brass-${edge.toFixed(2)}`,
    Array.from({ length: 22 }, (_, idx) => {
      const h = idx + 1;
      return (1 / Math.pow(h, 0.72 / Math.max(0.6, edge))) * (h === 1 ? 0.92 : 1.0) * Math.exp(-h / (16 * edge));
    }),
    'spread'
  );
}

// =========================================================================
// Shared Acoustic Helpers
// =========================================================================

const noiseBufCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function getPinkNoise(ctx: BaseAudioContext, fallback: AudioBuffer | null): AudioBuffer {
  let buf = noiseBufCache.get(ctx);
  if (!buf) {
    buf = createColoredNoiseBuffer(ctx, 'pink');
    noiseBufCache.set(ctx, buf);
  }
  return buf ?? fallback ?? createColoredNoiseBuffer(ctx, 'white');
}

export function applyBodyResonators(
  ctx: BaseAudioContext,
  input: AudioNode,
  bands: EqBand[],
  time: number
): AudioNode {
  let node = input;
  for (const b of bands) {
    const f = ctx.createBiquadFilter();
    f.type = b.type;
    f.frequency.setValueAtTime(Math.max(30, Math.min(18000, b.freq)), time);
    f.Q.setValueAtTime(Math.max(0.25, Math.min(16, b.q)), time);
    if (b.type === 'peaking' || b.type === 'lowshelf' || b.type === 'highshelf') {
      f.gain.setValueAtTime(b.gainDb, time);
    }
    node.connect(f);
    node = f;
  }
  return node;
}

function addTransientNoiseBurst(
  ctx: BaseAudioContext,
  noiseBuf: AudioBuffer,
  dest: AudioNode,
  time: number,
  durSec: number,
  freqHz: number,
  q: number,
  amp: number,
  filterType: BiquadFilterType = 'bandpass',
  attackSec = 0.002,
  stoppable?: Array<{ stop: (t: number) => void }>
): void {
  if (amp <= 0.0005 || durSec <= 0.003) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filt = ctx.createBiquadFilter();
  filt.type = filterType;
  filt.frequency.setValueAtTime(Math.max(60, Math.min(14000, freqHz)), time);
  if (filterType === 'bandpass' || filterType === 'peaking') filt.Q.setValueAtTime(q, time);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(amp, time + Math.min(attackSec, durSec * 0.4));
  g.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
  src.connect(filt);
  filt.connect(g);
  g.connect(dest);
  // Randomize start offset slightly so consecutive notes don't sound identical
  const startOff = Math.random() * Math.max(0, noiseBuf.duration - durSec - 0.05);
  src.start(time, startOff, durSec + 0.02);
  src.stop(time + durSec + 0.03);
  stoppable?.push(src);
}

function addContinuousBreath(
  ctx: BaseAudioContext,
  noiseBuf: AudioBuffer,
  dest: AudioNode,
  time: number,
  stopTime: number,
  freqHz: number,
  q: number,
  amp: number,
  att: number,
  holdEnd: number,
  rel: number,
  stoppable: Array<{ stop: (t: number) => void }>
): void {
  if (amp <= 0.0005) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.setValueAtTime(Math.max(180, Math.min(12000, freqHz)), time);
  filt.Q.setValueAtTime(q, time);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(amp, time + Math.max(0.01, att));
  g.gain.setValueAtTime(amp * 0.82, time + holdEnd);
  g.gain.exponentialRampToValueAtTime(0.0001, time + holdEnd + rel);
  src.connect(filt);
  filt.connect(g);
  g.connect(dest);
  const startOff = Math.random() * Math.max(0.1, noiseBuf.duration - 0.2);
  src.start(time, startOff);
  src.stop(stopTime);
  stoppable.push(src);
}

// =========================================================================
// Fractional-Delay Extended Karplus-Strong Physical String Synthesizer
// =========================================================================

export interface RealisticPluckParams {
  freq: number;
  durSec: number;
  damping01?: number;      // 0..1 higher = brighter/longer upper harmonics
  pickPos?: number;        // 0.06..0.5 pluck position along string (comb filter)
  brightness?: number;     // 0.1..1.0 excitation lowpass factor
  decayBase?: number;      // feedback factor ~0.990..0.9985
  decayKeyScale?: number;  // high-note extra damping
  vel01?: number;          // 0..1 velocity (harder = brighter pick)
  buzz?: number;           // 0..1 sitar jawari nonlinearity
}

/**
 * Extended Karplus-Strong physical string model with:
 * - Fractional delay line interpolation (accurate pitch up into upper octaves!)
 * - Pick-position comb filtering (models actual pluck location along the string)
 * - Velocity-dependent lowpass excitation (soft thumb vs sharp pick)
 * - Optional jawari bridge buzz waveshaping (for sitar)
 */
export function buildRealisticPluckBuffer(ctx: BaseAudioContext, params: RealisticPluckParams): AudioBuffer {
  const sr = ctx.sampleRate;
  const safeFreq = Math.max(32, Math.min(4200, params.freq));
  const length = Math.min(Math.floor(sr * 4.5), Math.max(Math.floor(sr * 0.22), Math.floor(sr * params.durSec)));
  const buf = ctx.createBuffer(1, length, sr);
  const out = buf.getChannelData(0);

  const damping = Math.max(0, Math.min(1, params.damping01 ?? 0.55));
  const vel01 = Math.max(0.1, Math.min(1, params.vel01 ?? 0.8));
  const brightness = Math.max(0.12, Math.min(1, (params.brightness ?? 0.72) * (0.55 + 0.45 * vel01)));
  const pickPos = Math.max(0.05, Math.min(0.5, params.pickPos ?? 0.19));
  const buzz = Math.max(0, Math.min(1, params.buzz ?? 0));

  // Fractional delay compensates for the 0.5-sample phase delay of the 2-point averaging lowpass
  const exactDelay = Math.max(2.0, sr / safeFreq - 0.5);
  const intDelay = Math.floor(exactDelay);
  const frac = exactDelay - intDelay;

  const bufSize = intDelay + 4;
  const ring = new Float32Array(bufSize);

  // Generate lowpass-filtered noise excitation (models finger/plectrum compliance)
  const rawLen = Math.max(4, intDelay + 1);
  const raw = new Float32Array(rawLen);
  let lpState = 0;
  const excAlpha = 0.08 + brightness * 0.82;
  for (let i = 0; i < rawLen; i++) {
    const w = Math.random() * 2 - 1;
    lpState += (w - lpState) * excAlpha;
    raw[i] = lpState;
  }

  // Pick-position comb filter: subtracts delayed copy proportional to pluck distance
  const pickShift = Math.max(1, Math.min(rawLen - 1, Math.round(rawLen * pickPos)));
  let maxAbs = 0.001;
  for (let i = 0; i < rawLen; i++) {
    const comb = raw[i] - (i >= pickShift ? raw[i - pickShift] : 0) * 0.92;
    ring[i] = comb;
    const a = Math.abs(comb);
    if (a > maxAbs) maxAbs = a;
  }
  // Remove DC and normalize excitation
  let dc = 0;
  for (let i = 0; i < rawLen; i++) dc += ring[i];
  dc /= rawLen;
  for (let i = 0; i < rawLen; i++) ring[i] = (ring[i] - dc) / maxAbs;

  // Pitch-scaled decay: higher strings lose energy faster than heavy bass strings
  const octAboveLow = Math.max(0, Math.log2(safeFreq / 110));
  const keyScale = params.decayKeyScale ?? 0.35;
  const baseFb = params.decayBase ?? 0.996;
  // Blend between 2-point average and direct tap for controllable brightness damping
  const lpBlend = 0.16 + (1 - damping) * 0.62;
  const feedback = Math.max(0.92, Math.min(0.9992, baseFb - (1 - damping) * 0.008 - octAboveLow * keyScale * 0.0045));

  let writeIdx = 0;
  let prevSample = 0;
  for (let i = 0; i < length; i++) {
    // Fractional read index behind writeIdx
    const readPos0 = (writeIdx - intDelay + bufSize * 2) % bufSize;
    const readPos1 = (readPos0 - 1 + bufSize) % bufSize;
    const cur = ring[readPos0] * (1 - frac) + ring[readPos1] * frac;

    let sample = cur;
    if (buzz > 0.02) {
      // Sitar jawari bridge buzz: soft asymmetric clip against curved bone bridge
      const driven = sample * (1 + buzz * 1.4);
      sample = driven > 0.28 ? 0.28 + (driven - 0.28) * 0.18 : Math.tanh(driven);
    }
    out[i] = sample;

    // Two-point weighted lowpass loop filter
    const filtered = cur * (1 - lpBlend * 0.5) + prevSample * (lpBlend * 0.5);
    ring[writeIdx] = filtered * feedback;
    prevSample = cur;
    writeIdx = (writeIdx + 1) % bufSize;
  }

  return buf;
}

// =========================================================================
// Instrument-Specific Physical & Spectral Configurations
// =========================================================================

const PLUCK_CONFIGS: Record<string, PluckConfig> = {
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

const MODAL_CONFIGS: Record<string, {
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
    // Classic aluminum bar tuning: 1 : 4 : 10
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
    // Classic rosewood arch-tuned bar: 1 : 3.98 : 9.2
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
    // Classic orchestral chime ratios producing iconic bell strike tone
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
    // Trinidad steel pan tuned dent: 1 : 2.0 : 2.98 (+ shimmer detune)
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

const BOWED_CONFIGS: Record<string, {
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

const BRASS_CONFIGS: Record<string, {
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

const SOLO_VOICE_FORMANTS: Record<string, { formants: [number, number, number]; vibDelay: number; vibFade: number; breath: number; gainTrim: number }> = {
  'soprano-voice': { formants: [780, 1280, 2950], vibDelay: 0.16, vibFade: 0.24, breath: 0.07, gainTrim: 1.05 },
  'alto-voice':    { formants: [690, 1120, 2650], vibDelay: 0.18, vibFade: 0.26, breath: 0.065, gainTrim: 1.1 },
  'tenor-voice':   { formants: [600, 1020, 2450], vibDelay: 0.19, vibFade: 0.28, breath: 0.055, gainTrim: 1.15 },
  'bass-voice':    { formants: [480, 880, 2250],  vibDelay: 0.22, vibFade: 0.3,  breath: 0.045, gainTrim: 1.25 },
};

// Which default engine each acoustic instrument uses, so if a user explicitly swaps
// engines in Sound Lab (e.g., to 'sampler' or 'wavetable'), we respect their override!
const DEFAULT_ACOUSTIC_ENGINES: Record<string, string> = {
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
};

export function isAcousticModelActive(instrumentId: string | undefined, patchEngine: string | undefined): boolean {
  if (!instrumentId) return false;
  const expected = DEFAULT_ACOUSTIC_ENGINES[instrumentId];
  if (!expected) return false;
  const actual = patchEngine ?? 'analog';
  // Allow both legacy 'analog' patches loaded from older saved JSONs and current default engine
  return actual === expected || actual === 'analog';
}

export function isDefaultInstrumentEngine(instrumentId: string | undefined, patchEngine: string | undefined): boolean {
  return isAcousticModelActive(instrumentId, patchEngine);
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

export function buildAcousticVoice(inp: AcousticBuildInput): AcousticBuildResult {
  const {
    ctx, noiseBuffer, instrumentId, patch, midi, freq, time, durSec, holdEnd, stopTime,
    att, rel, velFactor, applyPitchEnvelope,
  } = inp;
  const pinkNoise = getPinkNoise(ctx, noiseBuffer);
  const bus = ctx.createGain();
  const stoppable: Array<{ stop: (t: number) => void }> = [];
  const freqTargets: OscillatorNode[] = [];
  const formantFilters: BiquadFilterNode[] = [];
  const pitchRatioAboveC4 = Math.pow(2, (midi - 60) / 12);

  // -----------------------------------------------------------------------
  // 1. GRAND PIANO: 3 detuned inharmonic strings + dual-stage decay + felt hammer
  // -----------------------------------------------------------------------
  if (instrumentId === 'grand-piano') {
    // Bass notes ring long, high notes sparkle and die away quickly
    const keyDecayMult = Math.max(0.24, Math.min(2.6, Math.pow(2, (60 - midi) / 28)));
    const B = midi < 48 ? 0.00018 : midi < 72 ? 0.00032 : 0.00058;
    const maxPartials = midi >= 84 ? 5 : midi >= 72 ? 7 : midi >= 56 ? 9 : 12;
    const unisonCents = midi < 36 ? [0] : midi < 52 ? [-1.1, 1.1] : [-1.8, 0, 1.8];

    // Brightness rises dramatically with velocity (soft felt vs bright strike)
    const brightExp = 0.55 + velFactor * 0.55;
    for (let u = 0; u < unisonCents.length; u++) {
      const uGain = ctx.createGain();
      uGain.gain.value = 0.72 / Math.sqrt(unisonCents.length);
      uGain.connect(bus);
      for (let n = 1; n <= maxPartials; n++) {
        // Stretched inharmonic piano partial frequency
        const pFreq = freq * n * Math.sqrt(1 + B * n * n);
        if (pFreq > 15500) break;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        applyPitchEnvelope(osc, pFreq);
        osc.detune.setValueAtTime(unisonCents[u] + (n > 1 ? (u - 1) * 0.4 : 0), time);
        // Upper harmonics decay much faster than fundamental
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

    // Felt hammer strike thump (low-mid thud + tiny key-action click)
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

  // -----------------------------------------------------------------------
  // 2. ELECTRIC PIANO (Rhodes-style tine + warm tonebar + velocity bark)
  // -----------------------------------------------------------------------
  if (instrumentId === 'electric-piano') {
    const keyDecayMult = Math.max(0.35, Math.min(2.1, Math.pow(2, (60 - midi) / 32)));
    // Warm tonebar fundamental + soft 2nd/3rd bark harmonics
    const fund = ctx.createOscillator();
    fund.type = 'sine';
    applyPitchEnvelope(fund, freq);
    const fg = ctx.createGain();
    fg.gain.setValueAtTime(1.0, time);
    fg.gain.exponentialRampToValueAtTime(0.08, time + 1.65 * keyDecayMult);
    fund.connect(fg); fg.connect(bus);
    fund.start(time); fund.stop(stopTime);
    stoppable.push(fund); freqTargets.push(fund);

    // Slight asymmetric 2nd harmonic warmth (grows with velocity for Rhodes bark)
    const h2 = ctx.createOscillator();
    h2.type = 'sine';
    applyPitchEnvelope(h2, Math.min(14000, freq * 2));
    const h2g = ctx.createGain();
    const barkAmt = 0.14 + Math.pow(velFactor, 1.8) * 0.28;
    h2g.gain.setValueAtTime(barkAmt, time);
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

    // Iconic tine metallic ping transient (fast decaying high partial)
    [7.0, 14.08].forEach((ratio, idx) => {
      const tf = freq * ratio;
      if (tf > 14500) return;
      const tOsc = ctx.createOscillator();
      tOsc.type = 'sine';
      tOsc.frequency.setValueAtTime(tf, time);
      const tg = ctx.createGain();
      const tAmp = (idx === 0 ? 0.24 : 0.12) * Math.pow(velFactor, 1.2);
      tg.gain.setValueAtTime(tAmp, time);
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

  // -----------------------------------------------------------------------
  // 3. PIPE ORGAN & HAMMOND ORGAN: Authentic pipe/drawbar registration + chiff/key-click
  // -----------------------------------------------------------------------
  if (instrumentId === 'pipe-organ' || instrumentId === 'hammond-organ') {
    const isPipe = instrumentId === 'pipe-organ';
    const bars = patch.drawbars ?? (isPipe ? [1.0, 0.78, 0.56, 0.5, 0.34, 0.22] : [1.0, 0.72, 0.65, 0.3, 0.2, 0.1]);
    const ratios = isPipe ? [0.5, 1, 2, 3, 4, 6] : [1, 2, 3, 4, 6, 8];
    const norm = Math.max(1, bars.reduce((s, v) => s + v, 0));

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
      // Pipe wind-chiff onset puff
      addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.055, Math.min(4800, freq * 3.5), 2.2, 0.12, 'bandpass', 0.008, stoppable);
    } else {
      // Hammond mechanical key-click percussion transient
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

  // -----------------------------------------------------------------------
  // 4. MODAL MALLETS, BELLS & STEEL DRUM (Celesta, Vibraphone, Marimba, Chimes, Steel Pan)
  // -----------------------------------------------------------------------
  const modalCfg = MODAL_CONFIGS[instrumentId];
  if (modalCfg) {
    const keyDecayMult = Math.max(0.28, Math.min(2.0, Math.pow(2, (64 - midi) / (30 / Math.max(0.15, modalCfg.decayKeyScale)))));
    const totalDec = Math.max(0.12, modalCfg.baseDecaySec * keyDecayMult);
    modalCfg.partials.forEach((pt, idx) => {
      const pf = freq * pt.ratio;
      if (pf > 16500) return;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      applyPitchEnvelope(osc, pf);
      if (pt.detuneCents) osc.detune.setValueAtTime(pt.detuneCents, time);
      const pg = ctx.createGain();
      const brightScale = idx === 0 ? 1.0 : (0.55 + velFactor * 0.6);
      const amp = pt.amp * brightScale;
      const pDec = Math.max(0.035, totalDec * pt.decayMult);
      pg.gain.setValueAtTime(amp, time);
      pg.gain.exponentialRampToValueAtTime(0.0002, time + pDec);
      osc.connect(pg); pg.connect(bus);
      osc.start(time); osc.stop(Math.min(stopTime, time + pDec + 0.05));
      stoppable.push(osc);
      if (idx === 0) freqTargets.push(osc);
    });

    addTransientNoiseBurst(
      ctx, pinkNoise, bus, time, modalCfg.malletDur, modalCfg.malletFreq, 1.8, modalCfg.malletGain * velFactor, 'bandpass', 0.001, stoppable
    );

    const out = applyBodyResonators(ctx, bus, modalCfg.bodyEq, time);
    return { handled: true, output: out, stoppable, freqTargets, formantFilters, handlesNoise: true, gainTrim: modalCfg.gainTrim ?? 1.0 };
  }

  // -----------------------------------------------------------------------
  // 5. KALIMBA (Hybrid plucked wooden thumb-piano + metal tine modal ring)
  // -----------------------------------------------------------------------
  if (instrumentId === 'kalimba') {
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

    // Metallic tine harmonic shimmer (1 : 2.95 : 5.4)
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

  // -----------------------------------------------------------------------
  // 6. PHYSICAL PLUCKED STRINGS (Guitars, Bass, Harp, Harpsichord, Pizz, Koto, Sitar)
  // -----------------------------------------------------------------------
  const pluckCfg = PLUCK_CONFIGS[instrumentId];
  if (pluckCfg) {
    const userDamp = patch.pluckDamping ?? pluckCfg.damping;
    const renderDur = Math.max(0.4, Math.min(4.0, durSec + rel + 0.35));
    const mainBuf = buildRealisticPluckBuffer(ctx, {
      freq,
      durSec: renderDur,
      damping01: userDamp,
      pickPos: pluckCfg.pickPos,
      brightness: pluckCfg.brightness,
      decayBase: pluckCfg.decayBase,
      decayKeyScale: pluckCfg.decayKeyScale,
      vel01: velFactor,
      buzz: pluckCfg.buzz,
    });
    const src = ctx.createBufferSource();
    src.buffer = mainBuf;
    const sg = ctx.createGain();
    sg.gain.value = 1.52;
    src.connect(sg); sg.connect(bus);
    src.start(time); src.stop(stopTime);
    stoppable.push(src);

    // Secondary course (12-string folk shimmer, harpsichord 4' octave choir, sitar sympathetic)
    if (pluckCfg.twinCourse || pluckCfg.twinOctave) {
      const twinFreq = pluckCfg.twinOctave ? freq * 2 : freq * Math.pow(2, (pluckCfg.twinCourse ?? 0) / 1200);
      if (twinFreq < 12000) {
        const tSrc = ctx.createBufferSource();
        tSrc.buffer = buildRealisticPluckBuffer(ctx, {
          freq: twinFreq,
          durSec: renderDur * 0.9,
          damping01: Math.min(1, userDamp + 0.08),
          pickPos: Math.min(0.45, pluckCfg.pickPos * 1.15),
          brightness: pluckCfg.brightness,
          decayBase: pluckCfg.decayBase,
          decayKeyScale: pluckCfg.decayKeyScale,
          vel01: velFactor * 0.85,
          buzz: pluckCfg.buzz ? pluckCfg.buzz * 0.6 : 0,
        });
        const tg = ctx.createGain();
        tg.gain.value = 1.45 * (pluckCfg.twinGain ?? 0.3);
        tSrc.connect(tg); tg.connect(bus);
        tSrc.start(time); tSrc.stop(stopTime);
        stoppable.push(tSrc);
      }
    }

    // Sitar sympathetic drone shimmer (octave + fifth faint ring)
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

    // Electric bass pure sub support for rock-solid bottom end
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

    // Wooden body knock + pick/nail transient
    if (pluckCfg.bodyTapGain > 0.01) {
      addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.036, pluckCfg.bodyTapFreq, 2.8, pluckCfg.bodyTapGain * velFactor, 'bandpass', 0.001, stoppable);
    }
    if (pluckCfg.attackNoiseGain && pluckCfg.attackNoiseFreq && pluckCfg.attackNoiseDur) {
      addTransientNoiseBurst(ctx, pinkNoise, bus, time, pluckCfg.attackNoiseDur, pluckCfg.attackNoiseFreq, 1.9, pluckCfg.attackNoiseGain * velFactor, 'bandpass', 0.001, stoppable);
    }

    const out = applyBodyResonators(ctx, bus, pluckCfg.bodyEq, time);
    return {
      handled: true,
      output: out,
      stoppable,
      freqTargets,
      formantFilters,
      handlesNoise: true,
      vibratoDelaySec: pluckCfg.vibratoDelaySec,
      vibratoFadeSec: 0.25,
      gainTrim: 1.08,
    };
  }

  // -----------------------------------------------------------------------
  // 7. BOWED STRINGS (Violin, Viola, Cello, Contrabass, String Ensemble)
  // -----------------------------------------------------------------------
  const bowedCfg = BOWED_CONFIGS[instrumentId];
  if (bowedCfg) {
    const wave = makeBowedStringWave(ctx, bowedCfg.bright * (0.85 + velFactor * 0.28));
    const norm = 1 / Math.sqrt(bowedCfg.voices * 0.72);
    for (let v = 0; v < bowedCfg.voices; v++) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(wave);
      applyPitchEnvelope(osc, freq);
      const det = bowedCfg.voices === 1 ? 0 : ((v / (bowedCfg.voices - 1)) * 2 - 1) * bowedCfg.detune;
      osc.detune.setValueAtTime(det, time);
      const pan = ctx.createStereoPanner();
      pan.pan.value = bowedCfg.voices === 1 ? 0 : ((v / (bowedCfg.voices - 1)) * 2 - 1) * bowedCfg.spread;
      const g = ctx.createGain();
      g.gain.value = norm;
      osc.connect(g); g.connect(pan); pan.connect(bus);
      osc.start(time); osc.stop(stopTime);
      stoppable.push(osc);
      freqTargets.push(osc);
    }

    // Bow rosin attack scratch + continuous delicate rosin texture
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, Math.min(0.11, att + 0.03), bowedCfg.rosinFreq, 1.8, bowedCfg.scratchAmp * velFactor, 'bandpass', 0.012, stoppable);
    addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, bowedCfg.rosinFreq, 2.0, bowedCfg.rosinAmp * velFactor, att, holdEnd, rel, stoppable);

    const out = applyBodyResonators(ctx, bus, bowedCfg.bodyEq, time);
    return {
      handled: true,
      output: out,
      stoppable,
      freqTargets,
      formantFilters,
      handlesNoise: true,
      vibratoDelaySec: bowedCfg.vibDelay,
      vibratoFadeSec: bowedCfg.vibFade,
      gainTrim: bowedCfg.gainTrim ?? 1.05,
    };
  }

  // -----------------------------------------------------------------------
  // 8. WOODWINDS (Piccolo, Flute, Oboe, Clarinet, Bassoon, Alto Sax, Tenor Sax)
  // -----------------------------------------------------------------------
  if (instrumentId === 'flute' || instrumentId === 'piccolo') {
    const isPicc = instrumentId === 'piccolo';
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(makeFluteWave(ctx, 0.2 + velFactor * 0.35));
    applyPitchEnvelope(osc, freq);
    osc.connect(bus);
    osc.start(time); osc.stop(stopTime);
    stoppable.push(osc); freqTargets.push(osc);

    // Subtle octave-overblown air shimmer
    const airOsc = ctx.createOscillator();
    airOsc.type = 'sine';
    applyPitchEnvelope(airOsc, Math.min(16000, freq * 2));
    const ag = ctx.createGain();
    ag.gain.setValueAtTime(0.08 * velFactor, time);
    airOsc.connect(ag); ag.connect(bus);
    airOsc.start(time); airOsc.stop(stopTime);
    stoppable.push(airOsc);

    // Authentic embouchure breath chiff + airy halo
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

  if (instrumentId === 'oboe' || instrumentId === 'clarinet' || instrumentId === 'bassoon' || instrumentId === 'alto-sax' || instrumentId === 'tenor-sax') {
    const wave = instrumentId === 'oboe' ? makeOboeWave(ctx)
      : instrumentId === 'clarinet' ? makeClarinetWave(ctx)
      : instrumentId === 'bassoon' ? makeBassoonWave(ctx)
      : makeSaxWave(ctx, instrumentId === 'alto-sax' ? 1.1 : 0.85);

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    if (instrumentId === 'alto-sax' || instrumentId === 'tenor-sax') {
      // Expressive subtle upward lip scoop into pitch on saxophones
      const scoopStart = freq * Math.pow(2, -0.28 / 12);
      osc.frequency.setValueAtTime(Math.max(20, scoopStart), time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.048);
    } else {
      applyPitchEnvelope(osc, freq);
    }
    osc.connect(bus);
    osc.start(time); osc.stop(stopTime);
    stoppable.push(osc); freqTargets.push(osc);

    const reedEq: Record<string, EqBand[]> = {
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

    const chiffFreq = instrumentId === 'bassoon' ? 780 : instrumentId === 'oboe' ? 1900 : 1450;
    addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.04, chiffFreq, 2.2, 0.12 * velFactor, 'bandpass', 0.005, stoppable);
    addContinuousBreath(ctx, pinkNoise, bus, time, stopTime, chiffFreq * 1.1, 1.8, (instrumentId.includes('sax') ? 0.065 : 0.04) * velFactor, att, holdEnd, rel, stoppable);

    const out = applyBodyResonators(ctx, bus, reedEq[instrumentId], time);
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

  // -----------------------------------------------------------------------
  // 9. BRASS (Trumpet, French Horn, Trombone, Euphonium, Tuba)
  // -----------------------------------------------------------------------
  const brassCfg = BRASS_CONFIGS[instrumentId];
  if (brassCfg) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(makeBrassWave(ctx, brassCfg.edge * (0.8 + velFactor * 0.35)));
    // Lip-buzz pitch scoop at note onset
    const scoopStart = freq * Math.pow(2, brassCfg.scoopCents / 1200);
    osc.frequency.setValueAtTime(Math.max(20, scoopStart), time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + brassCfg.scoopSec);
    osc.connect(bus);
    osc.start(time); osc.stop(stopTime);
    stoppable.push(osc); freqTargets.push(osc);

    // Subtle second slightly detuned lip shimmer for warm orchestral thickness
    const osc2 = ctx.createOscillator();
    osc2.setPeriodicWave(makeBrassWave(ctx, brassCfg.edge * 0.85));
    osc2.frequency.setValueAtTime(Math.max(20, scoopStart), time);
    osc2.frequency.exponentialRampToValueAtTime(freq, time + brassCfg.scoopSec);
    osc2.detune.setValueAtTime(3.2, time);
    const g2 = ctx.createGain();
    g2.gain.value = 0.28;
    osc2.connect(g2); g2.connect(bus);
    osc2.start(time); osc2.stop(stopTime);
    stoppable.push(osc2); freqTargets.push(osc2);

    addTransientNoiseBurst(ctx, pinkNoise, bus, time, 0.032, brassCfg.tongueFreq, 2.0, brassCfg.tongueAmp * velFactor, 'bandpass', 0.004, stoppable);
    const out = applyBodyResonators(ctx, bus, brassCfg.bellEq, time);

    const effCut = Math.max(200, Math.min(12000, patch.cutoff));
    const velBloom = 0.55 + velFactor * 0.72;
    return {
      handled: true,
      output: out,
      stoppable,
      freqTargets,
      formantFilters,
      handlesNoise: true,
      vibratoDelaySec: brassCfg.vibDelay ?? 0.24,
      vibratoFadeSec: brassCfg.vibFade ?? 0.28,
      customFilterBloom: {
        startHz: Math.max(120, effCut * brassCfg.startRatio),
        peakHz: Math.max(280, Math.min(12000, effCut * brassCfg.peakRatio * velBloom)),
        sustainHz: Math.max(220, Math.min(10000, effCut * (0.78 + velFactor * 0.42))),
        attackSec: brassCfg.bloomAttack,
        decaySec: brassCfg.bloomDecay,
      },
      gainTrim: brassCfg.gainTrim ?? 1.05,
    };
  }

  // -----------------------------------------------------------------------
  // 10. SOLO VOICES & CHOIR (Glottal-pulse 3-formant vocal tract synthesis)
  // -----------------------------------------------------------------------
  const soloVoice = SOLO_VOICE_FORMANTS[instrumentId];
  if (soloVoice || instrumentId === 'choir-aah' || instrumentId === 'choir-ooh') {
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

    for (let v = 0; v < vCount; v++) {
      const o = ctx.createOscillator();
      o.setPeriodicWave(glottal);
      applyPitchEnvelope(o, freq);
      const det = ((v / (vCount - 1)) * 2 - 1) * detSpan;
      o.detune.setValueAtTime(det, time);
      const pan = ctx.createStereoPanner();
      pan.pan.value = isChoir ? ((v / (vCount - 1)) * 2 - 1) * 0.72 : 0;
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

  return { handled: false, stoppable, freqTargets, formantFilters };
}

/** Convenience helper used by unit tests to inspect pitch accuracy of Karplus-Strong buffers */
export function estimateBufferFundamentalHz(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.12);
  const windowLen = Math.min(2048, samples.length - start);
  if (windowLen < 128) return 0;
  // Normalized autocorrelation across musically plausible lags
  const minLag = Math.max(8, Math.floor(sampleRate / 2200));
  const maxLag = Math.min(Math.floor(windowLen / 2), Math.floor(sampleRate / 55));
  let bestLag = minLag;
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < maxLag; i++) {
      sum += samples[start + i] * samples[start + i + lag];
    }
    if (sum > bestCorr) {
      bestCorr = sum;
      bestLag = lag;
    }
  }
  // Parabolic interpolation around peak lag for sub-sample precision
  const corrAt = (lag: number) => {
    let s = 0;
    for (let i = 0; i < maxLag; i++) s += samples[start + i] * samples[start + i + lag];
    return s;
  };
  const prev = corrAt(Math.max(minLag, bestLag - 1));
  const next = corrAt(Math.min(maxLag, bestLag + 1));
  const denom = 2 * (prev - 2 * bestCorr + next);
  const delta = Math.abs(denom) > 1e-9 ? (prev - next) / denom : 0;
  return sampleRate / (bestLag + Math.max(-0.5, Math.min(0.5, delta)));
}
