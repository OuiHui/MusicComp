import { getInstrumentById } from '../core/instruments';
import type { SynthPatch } from '../core/types';
import { isDefaultInstrumentEngine } from './acousticConfigs';
import {
  centibelsToGain,
  findSf2Preset,
  parseSf2Blob,
  readSf2SampleSlice,
  resolveAllPresetZones,
  resolveSf2Zones,
  type Sf2ParsedBank,
  type Sf2Preset,
  type Sf2ResolvedZone,
} from './sf2Parser';

export interface Sf2InstrumentOverride {
  bankId: string;
  bank: number;
  program: number;
}

export interface Sf2BankSummary {
  id: string;
  fileName: string;
  name: string;
  sizeBytes: number;
  presetCount: number;
  persisted: boolean;
}

interface LoadedSf2Bank extends Sf2BankSummary {
  blob: Blob;
  parsed: Sf2ParsedBank;
}

interface Sf2Prefs {
  activeBankId: string | null; // null = use CDN / Synth bank from soundfontStore
  overrides: Record<string, Sf2InstrumentOverride>;
}

const PREFS_KEY = 'cadencelab.sf2Prefs.v1';
const IDB_NAME = 'cadencelab-sf2-db';
const IDB_STORE = 'banks';

function loadPrefs(): Sf2Prefs {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PREFS_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Sf2Prefs>;
      return {
        activeBankId: typeof parsed.activeBankId === 'string' ? parsed.activeBankId : null,
        overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { activeBankId: null, overrides: {} };
}

function savePrefs(prefs: Sf2Prefs): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

function openSf2Db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function slugBankId(fileName: string): string {
  const clean = fileName.replace(/\.sf2$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '');
  return clean.toLowerCase() || `sf2-${Date.now()}`;
}

export interface ResolvedSf2Binding {
  bankId: string;
  bank: number;
  program: number;
  isOverride: boolean;
}

class Sf2Store {
  private banks = new Map<string, LoadedSf2Bank>();
  private prefs: Sf2Prefs = loadPrefs();
  private buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
  private inflight = new Map<string, Promise<AudioBuffer | null>>();
  private listeners = new Set<() => void>();
  private hydrated = false;

  public onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    this.listeners.forEach((cb) => {
      try { cb(); } catch { /* ignore listener errors */ }
    });
  }

  public getActiveBankId(): string | null {
    return this.prefs.activeBankId;
  }

  public setActiveBankId(bankId: string | null): void {
    if (this.prefs.activeBankId === bankId) return;
    this.prefs.activeBankId = bankId;
    savePrefs(this.prefs);
    this.emit();
  }

  public getOverrides(): Record<string, Sf2InstrumentOverride> {
    return { ...this.prefs.overrides };
  }

  public getOverride(instrumentId: string | undefined): Sf2InstrumentOverride | null {
    if (!instrumentId) return null;
    return this.prefs.overrides[instrumentId] ?? null;
  }

  public setOverride(instrumentId: string, override: Sf2InstrumentOverride | null): void {
    if (!override) {
      delete this.prefs.overrides[instrumentId];
    } else {
      this.prefs.overrides[instrumentId] = { ...override };
    }
    savePrefs(this.prefs);
    this.emit();
  }

  public listBanks(): Sf2BankSummary[] {
    return [...this.banks.values()].map(({ id, fileName, name, sizeBytes, presetCount, persisted }) => ({
      id, fileName, name, sizeBytes, presetCount, persisted,
    }));
  }

  public getBank(bankId: string): LoadedSf2Bank | null {
    return this.banks.get(bankId) ?? null;
  }

  public getPresets(bankId: string): Sf2Preset[] {
    return this.banks.get(bankId)?.parsed.presets ?? [];
  }

  /** Hydrate any previously imported local .sf2 files stored in IndexedDB. */
  public async hydrateFromDb(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    const db = await openSf2Db();
    if (!db) return;
    try {
      const records = await new Promise<Array<{ id: string; fileName: string; blob: Blob }>>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve((req.result as Array<{ id: string; fileName: string; blob: Blob }>) ?? []);
        req.onerror = () => resolve([]);
      });
      for (const rec of records) {
        if (!rec?.blob || this.banks.has(rec.id)) continue;
        try {
          const parsed = await parseSf2Blob(rec.blob);
          this.banks.set(rec.id, {
            id: rec.id,
            fileName: rec.fileName,
            name: parsed.name || rec.fileName.replace(/\.sf2$/i, ''),
            sizeBytes: rec.blob.size,
            presetCount: parsed.presets.length,
            persisted: true,
            blob: rec.blob,
            parsed,
          });
        } catch {
          // Skip corrupted cached entry
        }
      }
      if (records.length > 0) this.emit();
    } finally {
      db.close();
    }
  }

  /** Import a user-selected local .sf2 File (parsed lazily; never uploaded anywhere). */
  public async importFile(file: File): Promise<Sf2BankSummary> {
    const parsed = await parseSf2Blob(file);
    const id = slugBankId(file.name);
    let persisted = false;

    // Persist in IndexedDB when browser quota allows (very large >500MB files may exceed quota)
    if (file.size <= 550 * 1024 * 1024) {
      const db = await openSf2Db();
      if (db) {
        persisted = await new Promise<boolean>((resolve) => {
          try {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put({ id, fileName: file.name, blob: file });
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
        db.close();
      }
    }

    const loaded: LoadedSf2Bank = {
      id,
      fileName: file.name,
      name: parsed.name || file.name.replace(/\.sf2$/i, ''),
      sizeBytes: file.size,
      presetCount: parsed.presets.length,
      persisted,
      blob: file,
      parsed,
    };
    this.banks.set(id, loaded);
    this.emit();
    return { id, fileName: loaded.fileName, name: loaded.name, sizeBytes: loaded.sizeBytes, presetCount: loaded.presetCount, persisted };
  }

  public async removeBank(bankId: string): Promise<void> {
    this.banks.delete(bankId);
    if (this.prefs.activeBankId === bankId) this.prefs.activeBankId = null;
    for (const [instId, ov] of Object.entries(this.prefs.overrides)) {
      if (ov.bankId === bankId) delete this.prefs.overrides[instId];
    }
    savePrefs(this.prefs);

    const db = await openSf2Db();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(bankId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      db.close();
    }
    this.emit();
  }

  /**
   * Determine if this instrument should play from a local .sf2 bank (via explicit override
   * or active global .sf2 bank) while respecting Sound Lab custom synth engine overrides.
   */
  public resolveBinding(instrumentId: string | undefined, patchEngine: string | undefined): ResolvedSf2Binding | null {
    if (!instrumentId) return null;
    if (!isDefaultInstrumentEngine(instrumentId, patchEngine)) return null;

    const ov = this.prefs.overrides[instrumentId];
    if (ov && this.banks.has(ov.bankId)) {
      return { bankId: ov.bankId, bank: ov.bank, program: ov.program, isOverride: true };
    }

    const activeId = this.prefs.activeBankId;
    if (!activeId) return null;
    const bank = this.banks.get(activeId);
    if (!bank) return null;

    const gmProgram = getInstrumentById(instrumentId).gmProgram;
    const preset = findSf2Preset(bank.parsed, 0, gmProgram);
    if (!preset) return null;
    return { bankId: activeId, bank: preset.bank, program: preset.program, isOverride: false };
  }

  private getCtxMap(ctx: BaseAudioContext): Map<string, AudioBuffer> {
    let map = this.buffers.get(ctx);
    if (!map) {
      map = new Map();
      this.buffers.set(ctx, map);
    }
    return map;
  }

  private zoneCacheKey(bankId: string, z: Sf2ResolvedZone): string {
    return `${bankId}:${z.sampleIndex}:${z.start}:${z.end}`;
  }

  private ensureZoneBuffer(ctx: BaseAudioContext, bank: LoadedSf2Bank, zone: Sf2ResolvedZone): Promise<AudioBuffer | null> {
    const key = this.zoneCacheKey(bank.id, zone);
    const map = this.getCtxMap(ctx);
    const cached = map.get(key);
    if (cached) return Promise.resolve(cached);

    const inflightKey = `${bank.id}:${zone.sampleIndex}:${zone.start}:${zone.end}`;
    const existing = this.inflight.get(inflightKey);
    if (existing) {
      return existing.then((buf) => {
        if (!buf) return null;
        map.set(key, buf);
        return buf;
      });
    }

    const p = readSf2SampleSlice(bank.blob, bank.parsed, zone.start, zone.end)
      .then((samples) => {
        if (!samples.length) return null;
        const sr = Math.max(8000, Math.min(192000, zone.sample.sampleRate || 44100));
        const buf = ctx.createBuffer(1, samples.length, sr);
        buf.getChannelData(0).set(samples);
        map.set(key, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        this.inflight.delete(inflightKey);
      });
    this.inflight.set(inflightKey, p);
    return p;
  }

  public getCachedZoneBuffer(ctx: BaseAudioContext, bankId: string, zone: Sf2ResolvedZone): AudioBuffer | null {
    return this.getCtxMap(ctx).get(this.zoneCacheKey(bankId, zone)) ?? null;
  }

  public getStatusLabel(instrumentId: string | undefined, patchEngine: string | undefined): { state: 'ready' | 'loading' | 'idle'; label: string } | null {
    const binding = this.resolveBinding(instrumentId, patchEngine);
    if (!binding) return null;
    const bank = this.banks.get(binding.bankId);
    if (!bank) return null;
    const tag = binding.isOverride ? `SF2 ★ ${bank.name.slice(0, 12)}` : `SF2 ${bank.name.slice(0, 14)}`;
    return { state: 'ready', label: tag };
  }

  /** Preload sample slices for an instrument's resolved SF2 preset (optionally limited to used MIDI notes). */
  public async preloadInstrument(
    ctx: BaseAudioContext | null,
    instrumentId: string | undefined,
    patchEngine?: string,
    midis?: number[]
  ): Promise<boolean> {
    if (!ctx) return false;
    const binding = this.resolveBinding(instrumentId, patchEngine);
    if (!binding) return false;
    const bank = this.banks.get(binding.bankId);
    if (!bank) return false;
    const preset = findSf2Preset(bank.parsed, binding.bank, binding.program);
    if (!preset) return false;

    const zones = resolveAllPresetZones(bank.parsed, preset, midis);
    // Avoid blocking on huge multi-velocity sweeps if user has hundreds of zones without specific midis
    const batch = midis?.length ? zones : zones.slice(0, 96);
    await Promise.all(batch.map((z) => this.ensureZoneBuffer(ctx, bank, z)));
    return batch.length > 0;
  }

  /** Kick off background decode for a single played note's zones. */
  public warmNoteZones(ctx: BaseAudioContext, binding: ResolvedSf2Binding, midi: number, velMidi: number): void {
    const bank = this.banks.get(binding.bankId);
    if (!bank) return;
    const preset = findSf2Preset(bank.parsed, binding.bank, binding.program);
    if (!preset) return;
    const zones = resolveSf2Zones(bank.parsed, preset, midi, velMidi);
    zones.forEach((z) => void this.ensureZoneBuffer(ctx, bank, z));
  }
}

export const sf2Store = new Sf2Store();

export interface PlaySf2Options {
  ctx: BaseAudioContext;
  instrumentId: string;
  patchEngine: string | undefined;
  midi: number;
  time: number;
  durSec: number;
  vel: number;
  dest: AudioNode;
  vol: number;
  patch: SynthPatch;
}

/**
 * Plays matched local .sf2 zones into the track's Web Audio strip (`dest`),
 * preserving velocity layers, loop points, tuning, initial lowpass filter,
 * stereo panning, and AHDSR volume envelope.
 */
export function playSf2Voice(opts: PlaySf2Options): { stopAt: (when: number) => void } | null {
  const { ctx, instrumentId, patchEngine, midi, time, durSec, vel, dest, vol, patch } = opts;
  const binding = sf2Store.resolveBinding(instrumentId, patchEngine);
  if (!binding) return null;
  const bank = sf2Store.getBank(binding.bankId);
  if (!bank) return null;
  const preset = findSf2Preset(bank.parsed, binding.bank, binding.program);
  if (!preset) return null;

  const vel01 = Math.max(0.05, Math.min(1, vel));
  const velMidi = Math.max(1, Math.min(127, Math.round(vel01 * 127)));
  const zones = resolveSf2Zones(bank.parsed, preset, midi, velMidi);
  if (!zones.length) return null;

  const ready: Array<{ zone: Sf2ResolvedZone; buffer: AudioBuffer }> = [];
  let missing = false;
  for (const z of zones) {
    const buf = sf2Store.getCachedZoneBuffer(ctx, bank.id, z);
    if (buf) ready.push({ zone: z, buffer: buf });
    else missing = true;
  }
  if (missing) sf2Store.warmNoteZones(ctx, binding, midi, velMidi);
  if (!ready.length) return null;

  const velSens = (patch.velSens ?? 85) / 100;
  const velFactor = 1 - velSens + velSens * vel01;
  const stopCallbacks: Array<(when: number) => void> = [];

  for (const { zone, buffer } of ready) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const semitones = (midi - zone.rootKey) * (zone.scaleTuning / 100) + zone.coarseTune;
    const totalCents = semitones * 100 + zone.fineTune + zone.sample.pitchCorrection;
    const playbackRate = Math.max(0.25, Math.min(4, Math.pow(2, totalCents / 1200)));
    src.playbackRate.setValueAtTime(playbackRate, time);

    const isLooping = zone.sampleMode === 1 || zone.sampleMode === 3;
    const sr = zone.sample.sampleRate || buffer.sampleRate;
    if (isLooping && zone.endLoop > zone.startLoop + 8) {
      src.loop = true;
      src.loopStart = Math.max(0, (zone.startLoop - zone.start) / sr);
      src.loopEnd = Math.min(buffer.duration, (zone.endLoop - zone.start) / sr);
    }

    const env = ctx.createGain();
    const zoneGain = centibelsToGain(zone.attenuationCb);
    // Gentle normalization for stereo pairs vs mono
    const layerTrim = ready.length > 1 ? 0.72 : 1.0;
    const peak = Math.max(0.0008, vol * velFactor * zoneGain * layerTrim);

    const att = Math.max(0.002, Math.min(1.5, zone.attackSec));
    const hold = Math.max(0, Math.min(2.0, zone.holdSec));
    const dec = Math.max(0.005, Math.min(4.0, zone.decaySec));
    const susLevel = Math.max(0.0008, peak * zone.sustainGain);
    const rel = Math.max(0.04, Math.min(3.5, Math.max(zone.releaseSec, patch.rel * 0.45)));

    const noteOff = time + Math.max(0.04, durSec);
    const endTime = isLooping ? noteOff + rel : Math.min(time + buffer.duration / playbackRate + 0.05, noteOff + rel);

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peak, time + att);
    if (hold > 0.002) env.gain.setValueAtTime(peak, time + att + hold);
    const decStart = time + att + hold;
    if (decStart < noteOff) {
      env.gain.exponentialRampToValueAtTime(susLevel, Math.min(noteOff, decStart + dec));
    }
    env.gain.setTargetAtTime(0.0001, noteOff, Math.max(0.015, rel / 4));

    let tail: AudioNode = src;
    if (zone.filterFcHz < 13000) {
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(Math.max(60, Math.min(20000, zone.filterFcHz)), time);
      lpf.Q.setValueAtTime(Math.max(0.1, Math.min(20, Math.pow(10, zone.filterQDb / 20) * 0.707)), time);
      tail.connect(lpf);
      tail = lpf;
    }

    tail.connect(env);
    if (Math.abs(zone.pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(zone.pan, time);
      env.connect(panner);
      panner.connect(dest);
    } else {
      env.connect(dest);
    }

    src.start(time);
    src.stop(Math.max(time + 0.05, endTime + 0.08));

    stopCallbacks.push((when: number) => {
      try {
        env.gain.cancelScheduledValues(when);
        env.gain.setTargetAtTime(0.0001, when, 0.025);
        src.stop(when + 0.1);
      } catch {
        // Already stopped
      }
    });
  }

  return {
    stopAt: (when: number) => stopCallbacks.forEach((fn) => fn(when)),
  };
}
