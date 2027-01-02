import type { SynthPatch } from '../core/types';
import { isDefaultInstrumentEngine } from './acousticModels';

export type SoundfontBankId = 'MusyngKite' | 'FluidR3_GM' | 'off';

export type SoundfontLoadState = 'idle' | 'loading' | 'ready' | 'error' | 'synth';

const STORAGE_KEY = 'cadencelab.soundfontBank.v1';
const CDN_BASE = 'https://gleitz.github.io/midi-js-soundfonts';

/** Maps CadenceLab instrument IDs to exact gleitz/midi-js-soundfonts GM names. */
export const INSTRUMENT_SOUNDFONT_MAP: Record<string, string> = {
  // Keys & Mallets
  'grand-piano': 'acoustic_grand_piano',
  'bright-piano': 'bright_acoustic_piano',
  'honky-tonk': 'honkytonk_piano',
  'electric-piano': 'electric_piano_1',
  'wurlitzer-ep': 'electric_piano_1',
  'fm-dx-ep': 'electric_piano_2',
  'harpsichord': 'harpsichord',
  'clavinet': 'clavinet',
  'pipe-organ': 'church_organ',
  'hammond-organ': 'drawbar_organ',
  'accordion': 'accordion',
  'celesta': 'celesta',
  'glockenspiel': 'glockenspiel',
  'vibraphone': 'vibraphone',
  'marimba': 'marimba',
  'xylophone': 'xylophone',
  'tubular-bells': 'tubular_bells',
  'timpani': 'timpani',
  // Guitars & Plucked
  'nylon-guitar': 'acoustic_guitar_nylon',
  'steel-guitar': 'acoustic_guitar_steel',
  'jazz-guitar': 'electric_guitar_jazz',
  'electric-guitar': 'electric_guitar_clean',
  'upright-bass': 'acoustic_bass',
  'electric-bass': 'electric_bass_finger',
  'fretless-bass': 'fretless_bass',
  'slap-bass': 'slap_bass_1',
  'banjo': 'banjo',
  'concert-harp': 'orchestral_harp',
  // Bowed Strings
  'violin': 'violin',
  'viola': 'viola',
  'cello': 'cello',
  'contrabass': 'contrabass',
  'string-ensemble': 'string_ensemble_1',
  'slow-strings': 'string_ensemble_2',
  'tremolo-strings': 'tremolo_strings',
  'pizzicato': 'pizzicato_strings',
  // Woodwinds
  'piccolo': 'piccolo',
  'flute': 'flute',
  'alto-flute': 'flute',
  'oboe': 'oboe',
  'english-horn': 'english_horn',
  'clarinet': 'clarinet',
  'bass-clarinet': 'clarinet',
  'bassoon': 'bassoon',
  'contrabassoon': 'bassoon',
  'soprano-sax': 'soprano_sax',
  'alto-sax': 'alto_sax',
  'tenor-sax': 'tenor_sax',
  'baritone-sax': 'baritone_sax',
  // Brass
  'trumpet': 'trumpet',
  'muted-trumpet': 'muted_trumpet',
  'flugelhorn': 'trumpet',
  'french-horn': 'french_horn',
  'trombone': 'trombone',
  'bass-trombone': 'trombone',
  'euphonium': 'trombone',
  'tuba': 'tuba',
  'brass-section': 'brass_section',
  // Voices / Choir
  'soprano-voice': 'choir_aahs',
  'alto-voice': 'choir_aahs',
  'tenor-voice': 'choir_aahs',
  'bass-voice': 'voice_oohs',
  'choir-aah': 'choir_aahs',
  'choir-ooh': 'voice_oohs',
  // World & Folk
  'kalimba': 'kalimba',
  'koto': 'koto',
  'sitar-pluck': 'sitar',
  'steel-drum': 'steel_drums',
};

const NOTE_CLASS_OFFSET: Record<string, number> = {
  C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11,
};

/** Parse MIDI.js note names (e.g. "A0", "Db4", "F#5") into MIDI note numbers (0..127). */
export function noteNameToMidi(name: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
  if (!m) return null;
  const base = NOTE_CLASS_OFFSET[m[1].toUpperCase()];
  if (base === undefined) return null;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const octave = Number(m[3]);
  const midi = (octave + 1) * 12 + base + acc;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** Decode a base64 string into an ArrayBuffer safely across browser & Node environments. */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  const buf = Buffer.from(cleaned, 'base64');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

/**
 * Safely parse a gleitz/midi-js-soundfonts `-mp3.js` payload into a map of MIDI -> MP3 ArrayBuffer.
 * Never uses eval() or injects script tags.
 */
export function parseMidiJsSoundfont(scriptText: string): Map<number, ArrayBuffer> {
  const out = new Map<number, ArrayBuffer>();
  const re = /["']([A-Ga-g][#b]?-?\d)["']\s*:\s*["']data:audio\/[^;]+;base64,([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(scriptText)) !== null) {
    const midi = noteNameToMidi(match[1]);
    if (midi === null) continue;
    try {
      out.set(midi, base64ToArrayBuffer(match[2]));
    } catch {
      // Skip malformed entry
    }
  }
  return out;
}

export function getSoundfontGmName(instrumentId: string | undefined): string | null {
  if (!instrumentId) return null;
  return INSTRUMENT_SOUNDFONT_MAP[instrumentId] ?? null;
}

export function getSoundfontUrl(bank: Exclude<SoundfontBankId, 'off'>, gmName: string): string {
  return `${CDN_BASE}/${bank}/${gmName}-mp3.js`;
}

function loadSavedBank(): SoundfontBankId {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw === 'MusyngKite' || raw === 'FluidR3_GM' || raw === 'off') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'MusyngKite';
}

interface RawInstrumentData {
  rawMap: Map<number, ArrayBuffer>;
  midis: number[];
}

export const SOUNDFONT_TARGET_RMS = 0.17;
export const SOUNDFONT_MAX_PEAK = 0.92;
export const SOUNDFONT_MIN_GAIN = 0.35;
export const SOUNDFONT_MAX_GAIN = 6.0;

/**
 * Measures the active loudness of a decoded SoundFont sample using its peak 120ms-window RMS
 * (fair for both sustained bowed/wind tones like violin/flute and decaying plucks like piano/harp)
 * and returns a clamped makeup gain targeting SOUNDFONT_TARGET_RMS without clipping.
 */
export function computeSoundfontMakeupGain(
  samples: ArrayLike<number>,
  sampleRate: number,
  extraChannels?: ArrayLike<number>[]
): number {
  const len = samples.length;
  if (!len || sampleRate <= 0) return 1.0;

  const scanLen = Math.min(len, Math.floor(sampleRate * 2.5));
  const winLen = Math.max(128, Math.floor(sampleRate * 0.12));
  const step = Math.max(1, Math.floor(winLen / 2));
  const stride = 4;

  let maxRms = 0;
  let peak = 0;
  const chCount = 1 + (extraChannels?.length ?? 0);

  for (let start = 0; start < scanLen; start += step) {
    const end = Math.min(scanLen, start + winLen);
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += stride) {
      let s = samples[i];
      if (extraChannels?.length) {
        for (let c = 0; c < extraChannels.length; c++) s += extraChannels[c][i];
        s /= chCount;
      }
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
      count++;
    }
    if (count > 0) {
      const rms = Math.sqrt(sumSq / count);
      if (rms > maxRms) maxRms = rms;
    }
  }

  // Never boost silence or corrupted noise-floor buffers
  if (maxRms < 0.005 || peak < 0.01) return 1.0;

  const rmsGain = SOUNDFONT_TARGET_RMS / maxRms;
  const peakSafeGain = SOUNDFONT_MAX_PEAK / peak;
  return Math.max(SOUNDFONT_MIN_GAIN, Math.min(SOUNDFONT_MAX_GAIN, Math.min(rmsGain, peakSafeGain)));
}

class SoundfontStore {
  private bank: SoundfontBankId = loadSavedBank();
  private rawCache = new Map<string, RawInstrumentData>();
  private loadingPromises = new Map<string, Promise<RawInstrumentData | null>>();
  private failedKeys = new Set<string>();
  private decodedCache = new WeakMap<BaseAudioContext, Map<string, Map<number, AudioBuffer>>>();
  private decodePromises = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();
  private bufferGainCache = new WeakMap<AudioBuffer, number>();
  private listeners = new Set<() => void>();

  public getBufferGain(buf: AudioBuffer): number {
    const cached = this.bufferGainCache.get(buf);
    if (cached !== undefined) return cached;
    const ch0 = buf.getChannelData(0);
    const extras: Float32Array[] = [];
    for (let c = 1; c < buf.numberOfChannels; c++) extras.push(buf.getChannelData(c));
    const gain = computeSoundfontMakeupGain(ch0, buf.sampleRate, extras.length ? extras : undefined);
    this.bufferGainCache.set(buf, gain);
    return gain;
  }

  public getBank(): SoundfontBankId {
    return this.bank;
  }

  public setBank(bank: SoundfontBankId): void {
    if (this.bank === bank) return;
    this.bank = bank;
    this.failedKeys.clear();
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, bank);
    } catch {
      // Ignore storage errors
    }
    this.emit();
  }

  public onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    this.listeners.forEach((cb) => {
      try { cb(); } catch { /* Ignore UI listener error */ }
    });
  }

  public shouldUseSoundfont(instrumentId: string | undefined, patchEngine: string | undefined): boolean {
    if (this.bank === 'off' || !instrumentId) return false;
    if (!getSoundfontGmName(instrumentId)) return false;
    // Allow user to switch a track to a custom synth engine (sampler/wavetable/fm4/etc.) in Sound Lab
    return isDefaultInstrumentEngine(instrumentId, patchEngine);
  }

  public getStatusForInstrument(instrumentId: string | undefined, patchEngine?: string): SoundfontLoadState {
    if (this.bank === 'off') return 'synth';
    const gm = getSoundfontGmName(instrumentId);
    if (!gm || !isDefaultInstrumentEngine(instrumentId, patchEngine)) return 'synth';
    const key = `${this.bank}:${gm}`;
    if (this.rawCache.has(key)) return 'ready';
    if (this.loadingPromises.has(key)) return 'loading';
    if (this.failedKeys.has(key)) return 'error';
    return 'idle';
  }

  private ensureRawLoaded(bank: Exclude<SoundfontBankId, 'off'>, gmName: string): Promise<RawInstrumentData | null> {
    const key = `${bank}:${gmName}`;
    const existing = this.rawCache.get(key);
    if (existing) return Promise.resolve(existing);
    if (this.failedKeys.has(key)) return Promise.resolve(null);
    const pending = this.loadingPromises.get(key);
    if (pending) return pending;

    const url = getSoundfontUrl(bank, gmName);
    const p = (async (): Promise<RawInstrumentData | null> => {
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const rawMap = parseMidiJsSoundfont(text);
        if (rawMap.size === 0) throw new Error('Empty soundfont payload');
        const midis = [...rawMap.keys()].sort((a, b) => a - b);
        const data: RawInstrumentData = { rawMap, midis };
        this.rawCache.set(key, data);
        return data;
      } catch {
        this.failedKeys.add(key);
        return null;
      } finally {
        this.loadingPromises.delete(key);
        this.emit();
      }
    })();

    this.loadingPromises.set(key, p);
    this.emit();
    return p;
  }

  private getDecodedMap(ctx: BaseAudioContext, key: string): Map<number, AudioBuffer> {
    let perCtx = this.decodedCache.get(ctx);
    if (!perCtx) { perCtx = new Map(); this.decodedCache.set(ctx, perCtx); }
    let map = perCtx.get(key);
    if (!map) { map = new Map(); perCtx.set(key, map); }
    return map;
  }

  private getDecodePromiseMap(ctx: BaseAudioContext): Map<string, Promise<AudioBuffer | null>> {
    let map = this.decodePromises.get(ctx);
    if (!map) { map = new Map(); this.decodePromises.set(ctx, map); }
    return map;
  }

  private findNearestMidi(midis: number[], target: number): number {
    let best = midis[0];
    let bestDist = Math.abs(best - target);
    for (let i = 1; i < midis.length; i++) {
      const d = Math.abs(midis[i] - target);
      if (d < bestDist) { bestDist = d; best = midis[i]; }
      else if (d > bestDist) break; // midis is sorted
    }
    return best;
  }

  private decodeNote(ctx: BaseAudioContext, key: string, raw: RawInstrumentData, midi: number): Promise<AudioBuffer | null> {
    const decoded = this.getDecodedMap(ctx, key);
    const existing = decoded.get(midi);
    if (existing) return Promise.resolve(existing);

    const pMap = this.getDecodePromiseMap(ctx);
    const pKey = `${key}:${midi}`;
    const inflight = pMap.get(pKey);
    if (inflight) return inflight;

    const bytes = raw.rawMap.get(midi);
    if (!bytes) return Promise.resolve(null);

    // Clone ArrayBuffer because decodeAudioData detaches its input buffer
    const copy = bytes.slice(0);
    const promise = ctx.decodeAudioData(copy)
      .then((buf) => {
        decoded.set(midi, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        pMap.delete(pKey);
      });
    pMap.set(pKey, promise);
    return promise;
  }

  /**
   * Kick off non-blocking fetch + decode for an instrument so subsequent notes play real SoundFont audio.
   * Pass `specificMidis` to prioritize decoding notes used in a score or offline render.
   */
  public preloadInstrument(ctx: BaseAudioContext | null, instrumentId: string | undefined, specificMidis?: number[]): Promise<boolean> {
    if (this.bank === 'off') return Promise.resolve(false);
    const gmName = getSoundfontGmName(instrumentId);
    if (!gmName) return Promise.resolve(false);
    const bank = this.bank;
    const key = `${bank}:${gmName}`;

    return this.ensureRawLoaded(bank, gmName).then(async (raw) => {
      if (!raw || !ctx) return Boolean(raw);
      const targets = specificMidis?.length
        ? [...new Set(specificMidis.map((m) => this.findNearestMidi(raw.midis, m)))]
        : raw.midis.filter((_, i) => i % 2 === 0 || (raw.midis[i] >= 48 && raw.midis[i] <= 84));
      await Promise.all(targets.map((m) => this.decodeNote(ctx, key, raw, m)));
      return true;
    });
  }

  /**
   * Synchronously look up a ready decoded AudioBuffer for live scheduling.
   * If the instrument isn't loaded or this specific note isn't decoded yet, schedules background loading
   * and returns the closest already-decoded note (if within 6 semitones) or null to fall back to synth.
   */
  public getReadyBuffer(
    ctx: BaseAudioContext,
    instrumentId: string | undefined,
    midi: number
  ): { buffer: AudioBuffer; playbackRate: number } | null {
    if (this.bank === 'off') return null;
    const gmName = getSoundfontGmName(instrumentId);
    if (!gmName) return null;
    const bank = this.bank;
    const key = `${bank}:${gmName}`;
    const raw = this.rawCache.get(key);
    if (!raw) {
      void this.preloadInstrument(ctx, instrumentId, [midi]);
      return null;
    }

    const nearest = this.findNearestMidi(raw.midis, midi);
    const decoded = this.getDecodedMap(ctx, key);
    const exact = decoded.get(nearest);
    if (exact) {
      return {
        buffer: exact,
        playbackRate: Math.pow(2, (midi - nearest) / 12),
      };
    }

    // Trigger immediate decode for this note so the next hit is exact
    void this.decodeNote(ctx, key, raw, nearest);

    // Meanwhile check if a nearby note is already decoded so we don't drop out to synth mid-phrase
    let closestDecoded: number | null = null;
    let bestDist = 7;
    decoded.forEach((_buf, dm) => {
      const d = Math.abs(dm - midi);
      if (d < bestDist) { bestDist = d; closestDecoded = dm; }
    });
    if (closestDecoded !== null) {
      const buf = decoded.get(closestDecoded)!;
      return {
        buffer: buf,
        playbackRate: Math.pow(2, (midi - closestDecoded) / 12),
      };
    }
    return null;
  }
}

export const soundfontStore = new SoundfontStore();

export interface PlaySoundfontOptions {
  ctx: BaseAudioContext;
  instrumentId: string;
  midi: number;
  time: number;
  durSec: number;
  vel: number;
  dest: AudioNode;
  vol: number;
  patch: SynthPatch;
}

/**
 * Plays a decoded real SoundFont sample into the track's Web Audio strip (`dest`)
 * with velocity scaling, natural release damping, and optional gentle pitch shift.
 */
export function playSoundfontVoice(opts: PlaySoundfontOptions): { stopAt: (when: number) => void } | null {
  const { ctx, instrumentId, midi, time, durSec, vel, dest, vol, patch } = opts;
  const hit = soundfontStore.getReadyBuffer(ctx, instrumentId, midi);
  if (!hit) return null;

  const src = ctx.createBufferSource();
  src.buffer = hit.buffer;
  src.playbackRate.setValueAtTime(Math.max(0.25, Math.min(4, hit.playbackRate)), time);

  const velSens = (patch.velSens ?? 85) / 100;
  const velFactor = 1 - velSens + velSens * Math.max(0.08, Math.min(1, vel));
  const makeupGain = soundfontStore.getBufferGain(hit.buffer);
  const peak = Math.max(0.001, velFactor * vol * makeupGain);

  // Subtle natural release envelope: keep full attack of the real recording!
  const env = ctx.createGain();
  const isPercussiveKeys =
    instrumentId === 'grand-piano' ||
    instrumentId === 'electric-piano' ||
    instrumentId === 'harpsichord' ||
    instrumentId === 'celesta' ||
    instrumentId === 'vibraphone' ||
    instrumentId === 'marimba' ||
    instrumentId === 'tubular-bells' ||
    instrumentId === 'nylon-guitar' ||
    instrumentId === 'steel-guitar' ||
    instrumentId === 'electric-guitar' ||
    instrumentId === 'concert-harp' ||
    instrumentId === 'pizzicato' ||
    instrumentId === 'kalimba' ||
    instrumentId === 'koto' ||
    instrumentId === 'sitar-pluck' ||
    instrumentId === 'steel-drum';

  const relSec = Math.max(0.09, Math.min(1.8, isPercussiveKeys ? Math.max(0.22, patch.rel) : patch.rel));
  const maxDur = Math.max(0.12, hit.buffer.duration / Math.max(0.25, hit.playbackRate));
  const holdEnd = Math.min(maxDur, Math.max(0.08, durSec));
  const fadeStart = Math.max(time + 0.02, Math.min(time + maxDur - 0.04, time + holdEnd));
  const fadeEnd = Math.max(fadeStart + 0.04, Math.min(time + maxDur + 0.02, fadeStart + relSec));

  env.gain.setValueAtTime(peak, time);
  env.gain.setValueAtTime(peak, fadeStart);
  env.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);

  // Connect cleanly into track's channel strip FX/reverb/delay/panning
  src.connect(env);
  env.connect(dest);
  src.start(time);
  const stopAtTime = Math.max(fadeEnd + 0.04, time + maxDur + 0.05);
  src.stop(stopAtTime);

  return {
    stopAt: (when: number) => {
      try {
        env.gain.cancelScheduledValues(when);
        env.gain.setTargetAtTime(0.0001, when, 0.025);
        src.stop(when + 0.1);
      } catch {
        // Already stopped
      }
    },
  };
}
