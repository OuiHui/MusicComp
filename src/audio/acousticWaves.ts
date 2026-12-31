import type { EqBand } from './acousticConfigs';
import { createColoredNoiseBuffer } from './wavetables';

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

export function makeGlottalWave(ctx: BaseAudioContext): PeriodicWave {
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

export function makeBowedStringWave(ctx: BaseAudioContext, bright = 1.0): PeriodicWave {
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

export function makeFluteWave(ctx: BaseAudioContext, airiness = 0.25): PeriodicWave {
  return makeHarmonicAmpsWave(ctx, `flute-${airiness.toFixed(2)}`, [
    1.0,
    0.22 + airiness * 0.25,
    0.08 + airiness * 0.14,
    0.03 + airiness * 0.05,
    0.015,
  ]);
}

export function makeOboeWave(ctx: BaseAudioContext): PeriodicWave {
  return makeHarmonicAmpsWave(
    ctx,
    'oboe-v1',
    [0.42, 0.95, 1.0, 0.88, 0.72, 0.52, 0.38, 0.28, 0.22, 0.18, 0.14, 0.11, 0.09, 0.07, 0.05],
    'spread'
  );
}

export function makeClarinetWave(ctx: BaseAudioContext): PeriodicWave {
  return makeHarmonicAmpsWave(
    ctx,
    'clarinet-v1',
    [1.0, 0.08, 0.62, 0.06, 0.36, 0.05, 0.22, 0.04, 0.14, 0.03, 0.09, 0.02, 0.06, 0.015, 0.04],
    'sine'
  );
}

export function makeBassoonWave(ctx: BaseAudioContext): PeriodicWave {
  return makeHarmonicAmpsWave(
    ctx,
    'bassoon-v1',
    [0.65, 1.0, 0.82, 0.62, 0.44, 0.28, 0.2, 0.15, 0.11, 0.08, 0.06, 0.04, 0.03],
    'spread'
  );
}

export function makeSaxWave(ctx: BaseAudioContext, bright = 1.0): PeriodicWave {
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

export function makeBrassWave(ctx: BaseAudioContext, edge = 1.0): PeriodicWave {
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

const noiseBufCache = new WeakMap<BaseAudioContext, AudioBuffer>();

export function getPinkNoise(ctx: BaseAudioContext, fallback: AudioBuffer | null): AudioBuffer {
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

export function addTransientNoiseBurst(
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
  const startOff = Math.random() * Math.max(0, noiseBuf.duration - durSec - 0.05);
  src.start(time, startOff, durSec + 0.02);
  src.stop(time + durSec + 0.03);
  stoppable?.push(src);
}

export function addContinuousBreath(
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

export interface RealisticPluckParams {
  freq: number;
  durSec: number;
  damping01?: number;
  pickPos?: number;
  brightness?: number;
  decayBase?: number;
  decayKeyScale?: number;
  vel01?: number;
  buzz?: number;
}

/**
 * Extended Karplus-Strong physical string model with fractional delay interpolation,
 * pick-position comb filtering, velocity lowpass, and optional jawari bridge buzz.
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

  const exactDelay = Math.max(2.0, sr / safeFreq - 0.5);
  const intDelay = Math.floor(exactDelay);
  const frac = exactDelay - intDelay;

  const bufSize = intDelay + 4;
  const ring = new Float32Array(bufSize);

  const rawLen = Math.max(4, intDelay + 1);
  const raw = new Float32Array(rawLen);
  let lpState = 0;
  const excAlpha = 0.08 + brightness * 0.82;
  for (let i = 0; i < rawLen; i++) {
    const w = Math.random() * 2 - 1;
    lpState += (w - lpState) * excAlpha;
    raw[i] = lpState;
  }

  const pickShift = Math.max(1, Math.min(rawLen - 1, Math.round(rawLen * pickPos)));
  let maxAbs = 0.001;
  for (let i = 0; i < rawLen; i++) {
    const comb = raw[i] - (i >= pickShift ? raw[i - pickShift] : 0) * 0.92;
    ring[i] = comb;
    const a = Math.abs(comb);
    if (a > maxAbs) maxAbs = a;
  }
  let dc = 0;
  for (let i = 0; i < rawLen; i++) dc += ring[i];
  dc /= rawLen;
  for (let i = 0; i < rawLen; i++) ring[i] = (ring[i] - dc) / maxAbs;

  const octAboveLow = Math.max(0, Math.log2(safeFreq / 110));
  const keyScale = params.decayKeyScale ?? 0.35;
  const baseFb = params.decayBase ?? 0.996;
  const lpBlend = 0.16 + (1 - damping) * 0.62;
  const feedback = Math.max(0.92, Math.min(0.9992, baseFb - (1 - damping) * 0.008 - octAboveLow * keyScale * 0.0045));

  let writeIdx = 0;
  let prevSample = 0;
  for (let i = 0; i < length; i++) {
    const readPos0 = (writeIdx - intDelay + bufSize * 2) % bufSize;
    const readPos1 = (readPos0 - 1 + bufSize) % bufSize;
    const cur = ring[readPos0] * (1 - frac) + ring[readPos1] * frac;

    let sample = cur;
    if (buzz > 0.02) {
      const driven = sample * (1 + buzz * 1.4);
      sample = driven > 0.28 ? 0.28 + (driven - 0.28) * 0.18 : Math.tanh(driven);
    }
    out[i] = sample;

    const filtered = cur * (1 - lpBlend * 0.5) + prevSample * (lpBlend * 0.5);
    ring[writeIdx] = filtered * feedback;
    prevSample = cur;
    writeIdx = (writeIdx + 1) % bufSize;
  }

  return buf;
}

/** Inspect pitch accuracy of Karplus-Strong buffers via normalized autocorrelation. */
export function estimateBufferFundamentalHz(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.12);
  const windowLen = Math.min(2048, samples.length - start);
  if (windowLen < 128) return 0;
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
