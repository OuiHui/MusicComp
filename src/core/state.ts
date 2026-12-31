import { buildBlueprint } from './blueprints';
import {
  DRUM_KITS,
  EXTRA_TRACK_COLORS,
  MAX_BARS,
  PPQ,
  SCALES,
  STEP_TICKS,
  makeSynthPatch,
} from './constants';
import { makeDefaultArp, makeDefaultMaster, makeDefaultMixer } from './grooves';
import { DEFAULT_INSTRUMENT_IDS, fitMidiToRange, getInstrumentById } from './instruments';
import { DEFAULT_TIME_SIG, getBarCount, getBarDurationTicks, getBarStartTick, normalizeTimeSig } from './meter';
import { buildChordPitches, uid } from './theory';
import type {
  AppState,
  ArpConfig,
  BlueprintName,
  ChannelMixer,
  ChordEvent,
  ClefType,
  CoreRemovableTrackKey,
  DrumPadConfig,
  InstrumentDef,
  PitchedRole,
  PitchedTrack,
  SerializedProject,
  SynthPatch,
  Track,
} from './types';

import { repairAllPitchedBars } from './scoreOps';

export * from './arrangement';
export * from './scoreOps';
export * from './transforms';

const STORAGE_KEY = 'cadencelab_project_v1';
const MAX_HISTORY = 50;

export function createInitialState(): AppState {
  return {
    bpm: 108,
    keyMode: 'C Major',
    timeSignature: { ...DEFAULT_TIME_SIG },
    timeSigChanges: {},
    keyChanges: {},
    tempoChanges: {},
    metadata: { title: 'Untitled Composition', subtitle: '', composer: '', copyright: '' },
    dynamics: [],
    hairpins: [],
    barlines: {},
    repeatStarts: [],
    voltas: {},
    navMarkers: {},
    textMarks: [],
    concertPitch: true,
    entryAccidental: 'auto',
    entryDotted: false,
    entryTriplet: false,
    entryRest: false,
    entryVoice: 1,
    entryArticulation: null,
    countIn: false,
    swing: 12,
    masterVolume: 0.84,
    timingMode: 'expressive',
    metronome: false,
    mode: 'sketch',
    drawerTab: 'grid',
    totalBars: 4,
    scoreZoom: 204,
    prZoom: 240,
    prSnapTicks: 120,
    drumKit: 'acoustic',
    recording: false,
    activeBar: 0,
    activePrLane: 'melody',
    activeBlueprint: 'bright',
    selectedChordBar: 0,
    drawDuration: 480,
    mentorOverlay: false,
    soundLabLane: 'melody',
    sidechainDepth: 35,
    sections: [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }],
    master: makeDefaultMaster(),
    chords: [],
    tracks: {
      melody: {
        role: 'melody', id: 'melody', name: '', sub: 'Warm Electric Piano',
        instrumentId: DEFAULT_INSTRUMENT_IDS.melody, color: '#5A9BD4',
        muted: false, solo: false, volume: 0.85, notes: [],
        synth: makeSynthPatch('melody'), mixer: makeDefaultMixer(28), arp: makeDefaultArp(),
      },
      harmony: {
        role: 'harmony', id: 'harmony', name: '', sub: 'Warm Synth Pad',
        instrumentId: DEFAULT_INSTRUMENT_IDS.harmony, color: '#E5A23A',
        muted: false, solo: false, volume: 0.62, notes: [],
        synth: makeSynthPatch('harmony'), mixer: makeDefaultMixer(42), arp: makeDefaultArp(),
      },
      bass: {
        role: 'bass', id: 'bass', name: '', sub: 'Classic Synth Bass',
        instrumentId: DEFAULT_INSTRUMENT_IDS.bass, color: '#4FA88B',
        muted: false, solo: false, volume: 0.82, notes: [],
        synth: makeSynthPatch('bass'), mixer: makeDefaultMixer(8), arp: makeDefaultArp(),
      },
      rhythm: {
        role: 'rhythm', name: '', sub: 'Drum Kit',
        muted: false, solo: false, volume: 0.85, notes: [],
        mixer: makeDefaultMixer(10),
      },
    },
    extraTracks: [],
    removedTracks: [],
    history: [],
    future: [],
  };
}

export const state: AppState = createInitialState();

export function getTotalBars(s: AppState = state): number {
  return getBarCount(s);
}

const REMOVABLE_CORE_KEYS: CoreRemovableTrackKey[] = ['harmony', 'bass', 'rhythm'];

export function isCoreTrackRemoved(key: string, s: AppState = state): boolean {
  return Array.isArray(s.removedTracks) && s.removedTracks.includes(key as CoreRemovableTrackKey);
}

export function getRemovedCoreTracks(s: AppState = state): CoreRemovableTrackKey[] {
  const list = s.removedTracks ?? [];
  return REMOVABLE_CORE_KEYS.filter((k) => list.includes(k));
}

function ensureValidActivePitchedLanes(s: AppState): void {
  const pitched = getAllPitchedTracks(s);
  const fallback = pitched.length ? getTrackKey(pitched[0]) : 'melody';
  const validKeys = new Set(pitched.map((t) => getTrackKey(t)));
  if (!validKeys.has(s.soundLabLane)) s.soundLabLane = fallback;
  if (!validKeys.has(s.activePrLane)) s.activePrLane = fallback;
}

export function removeCoreTrack(key: CoreRemovableTrackKey, targetState: AppState = state): boolean {
  if (!REMOVABLE_CORE_KEYS.includes(key)) return false;
  if (!Array.isArray(targetState.removedTracks)) targetState.removedTracks = [];
  if (targetState.removedTracks.includes(key)) return false;
  saveSnapshot(targetState);
  targetState.removedTracks.push(key);
  targetState.tracks[key].muted = false;
  targetState.tracks[key].solo = false;
  targetState.tracks[key].notes = [];
  ensureValidActivePitchedLanes(targetState);
  return true;
}

export function addCoreTrack(key: CoreRemovableTrackKey, targetState: AppState = state): boolean {
  if (!REMOVABLE_CORE_KEYS.includes(key)) return false;
  if (!Array.isArray(targetState.removedTracks)) targetState.removedTracks = [];
  const idx = targetState.removedTracks.indexOf(key);
  if (idx < 0) return false;
  saveSnapshot(targetState);
  targetState.removedTracks.splice(idx, 1);
  targetState.tracks[key].muted = false;
  targetState.tracks[key].solo = false;
  return true;
}

function getDefaultTrackOrder(s: AppState): string[] {
  return ['melody', 'harmony', 'bass', ...(s.extraTracks ?? []).map((t) => getTrackKey(t)), 'rhythm'];
}

function isDefaultTrackOrder(order: string[] | undefined, s: AppState): boolean {
  if (!order?.length) return true;
  const def = getDefaultTrackOrder(s);
  const defSet = new Set(def);
  const filtered = order.filter((k) => defSet.has(k));
  const merged = [...filtered, ...def.filter((k) => !filtered.includes(k))];
  return merged.length === def.length && merged.every((k, i) => k === def[i]);
}

function getOrderedTrackKeys(s: AppState): string[] {
  const def = getDefaultTrackOrder(s);
  const order = s.trackOrder ?? [];
  if (!order.length) return def;
  const defSet = new Set(def);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of order) {
    if (defSet.has(k) && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  for (const k of def) {
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

export function getAllTracks(s: AppState = state): Track[] {
  const byKey = new Map<string, Track>();
  byKey.set('melody', s.tracks.melody);
  if (!isCoreTrackRemoved('harmony', s)) byKey.set('harmony', s.tracks.harmony);
  if (!isCoreTrackRemoved('bass', s)) byKey.set('bass', s.tracks.bass);
  for (const et of s.extraTracks ?? []) byKey.set(getTrackKey(et), et);
  if (!isCoreTrackRemoved('rhythm', s)) byKey.set('rhythm', s.tracks.rhythm);

  const out: Track[] = [];
  for (const k of getOrderedTrackKeys(s)) {
    const tr = byKey.get(k);
    if (tr) out.push(tr);
  }
  return out;
}

export function getAllPitchedTracks(s: AppState = state): PitchedTrack[] {
  return getAllTracks(s).filter((t): t is PitchedTrack => t.role !== 'rhythm');
}

export function getMuteSoloCounts(s: AppState = state): { mutedCount: number; soloCount: number } {
  let mutedCount = 0;
  let soloCount = 0;
  for (const t of getAllTracks(s)) {
    if (t.muted) mutedCount++;
    if (t.solo) soloCount++;
  }
  return { mutedCount, soloCount };
}

export function clearAllMutes(targetState: AppState = state): number {
  const muted = getAllTracks(targetState).filter((t) => t.muted);
  if (!muted.length) return 0;
  for (const t of muted) t.muted = false;
  return muted.length;
}

export function clearAllSolos(targetState: AppState = state): number {
  const soloed = getAllTracks(targetState).filter((t) => t.solo);
  if (!soloed.length) return 0;
  for (const t of soloed) t.solo = false;
  return soloed.length;
}

export function moveTrackInOrder(
  fromKey: string,
  targetKey: string,
  position: 'before' | 'after' = 'before',
  targetState: AppState = state
): boolean {
  if (!fromKey || !targetKey || fromKey === targetKey) return false;
  const current = getOrderedTrackKeys(targetState);
  const fromIdx = current.indexOf(fromKey);
  if (fromIdx < 0 || !current.includes(targetKey)) return false;

  const next = [...current];
  next.splice(fromIdx, 1);
  const tgtIdx = next.indexOf(targetKey);
  if (tgtIdx < 0) return false;
  next.splice(position === 'after' ? tgtIdx + 1 : tgtIdx, 0, fromKey);

  if (next.every((k, i) => k === current[i])) return false;
  saveSnapshot(targetState);
  targetState.trackOrder = isDefaultTrackOrder(next, targetState) ? undefined : next;
  return true;
}

export function getTrackKey(track: Track): string {
  return track.role === 'rhythm' ? 'rhythm' : (track.id ?? track.role);
}

export function getPitchedTrackById(id: string, s: AppState = state): PitchedTrack {
  if (id === 'melody') return s.tracks.melody;
  if (id === 'harmony') return s.tracks.harmony;
  if (id === 'bass') return s.tracks.bass;
  return s.extraTracks.find((t) => t.id === id) ?? s.tracks.melody;
}

export function getTrackClef(track: Track): ClefType {
  if (track.role === 'rhythm') return 'perc';
  if (track.clef) return track.clef;
  return getInstrumentById(track.instrumentId, track.role).clef ?? (track.role === 'bass' ? 'bass' : 'treble');
}

export function setTrackClef(trackId: string, clef: ClefType, targetState: AppState = state): void {
  if (trackId === 'rhythm') return;
  saveSnapshot(targetState);
  getPitchedTrackById(trackId, targetState).clef = clef;
}

const LEGACY_CORE_NAMES = /^(MELODY|HARMONY|BASS|DRUMS)$/i;
const LEGACY_EXTRA_NAMES = /^LAYER\s+\d+$/i;

function normalizeLoadedTrackName(raw: unknown, legacyPattern: RegExp): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().slice(0, 24);
  if (!clean || legacyPattern.test(clean)) return '';
  return clean;
}

export function getTrackInstrumentLabel(track: Track, s: AppState = state): string {
  if (track.role === 'rhythm') {
    return DRUM_KITS.find((k) => k.id === s.drumKit)?.label ?? 'Drum Kit';
  }
  return getInstrumentById(track.instrumentId, track.role).name;
}

export function getTrackCustomName(track: Track): string {
  return (track.name ?? '').trim();
}

/** Primary display label: optional custom name if set, otherwise the instrument/kit name. */
export function getTrackDisplayName(track: Track, s: AppState = state): string {
  return getTrackCustomName(track) || getTrackInstrumentLabel(track, s);
}

/** Secondary label shown beneath the primary name (only when a custom name overrides the instrument). */
export function getTrackSubLabel(track: Track, s: AppState = state): string {
  return getTrackCustomName(track) ? getTrackInstrumentLabel(track, s) : '';
}

export function renameTrack(trackId: string, name: string, targetState: AppState = state): void {
  const clean = name.trim().slice(0, 24);
  const track = trackId === 'rhythm' ? targetState.tracks.rhythm : getPitchedTrackById(trackId, targetState);
  if ((track.name ?? '').trim() === clean) return;
  saveSnapshot(targetState);
  track.name = clean;
}

export function getDrumPadConfig(midi: number, s: AppState = state): DrumPadConfig {
  return s.drumPads?.[midi] ?? { pitch: 0, decay: 1.0, tone: 1.0, drive: 0, gain: 1.0 };
}

export function setDrumPadConfig(midi: number, partial: Partial<DrumPadConfig>, s: AppState = state): DrumPadConfig {
  if (!s.drumPads) s.drumPads = {};
  const next: DrumPadConfig = { ...getDrumPadConfig(midi, s), ...partial };
  s.drumPads[midi] = next;
  return next;
}

export function getTrackMixer(track: Track): ChannelMixer {
  if (!track.mixer) {
    track.mixer = makeDefaultMixer(track.role === 'rhythm' ? 10 : track.synth.macros.space);
  }
  return track.mixer;
}

export function getTrackArp(track: PitchedTrack): ArpConfig {
  if (!track.arp) track.arp = makeDefaultArp();
  return track.arp;
}

export function clonePatch(patch: SynthPatch): SynthPatch {
  return {
    ...patch,
    macros: { ...patch.macros },
    ...(patch.drawbars ? { drawbars: [...patch.drawbars] as [number, number, number, number, number, number] } : {}),
    ...(patch.fm4Ops ? { fm4Ops: patch.fm4Ops.map((op) => ({ ...op })) as SynthPatch['fm4Ops'] } : {}),
    ...(patch.modMatrix ? { modMatrix: patch.modMatrix.map((r) => ({ ...r })) } : {}),
  };
}

export function getTrackInstrument(idOrRole: string, targetState: AppState = state): InstrumentDef {
  const track = getPitchedTrackById(idOrRole, targetState);
  return getInstrumentById(track.instrumentId, track.role);
}

export function setTrackInstrument(
  idOrRole: string,
  instrumentId: string,
  pushHistory = true,
  targetState: AppState = state
): InstrumentDef {
  const track = getPitchedTrackById(idOrRole, targetState);
  const inst = getInstrumentById(instrumentId, track.role);
  if (pushHistory) saveSnapshot(targetState);
  track.instrumentId = inst.id;
  track.sub = inst.name;
  track.clef = inst.clef;
  track.synth = clonePatch(inst.patch);
  const mixer = getTrackMixer(track);
  mixer.reverbSend = inst.patch.macros.space;
  mixer.delaySend = inst.patch.delaySend ?? 0;
  mixer.chorusSend = inst.patch.chorus ?? 0;
  mixer.drive = inst.patch.drive ?? 0;
  return inst;
}

export function addExtraTrack(instrumentId = 'violin', customName?: string, targetState: AppState = state): PitchedTrack | null {
  saveSnapshot(targetState);
  const inst = getInstrumentById(instrumentId, 'melody');
  const idx = targetState.extraTracks.length;
  const track: PitchedTrack = {
    role: inst.recommendedRoles[0] ?? 'melody',
    id: `extra-${uid()}`,
    name: customName ? customName.trim().slice(0, 24) : '',
    sub: inst.name,
    instrumentId: inst.id,
    clef: inst.clef,
    color: EXTRA_TRACK_COLORS[idx % EXTRA_TRACK_COLORS.length],
    muted: false,
    solo: false,
    volume: 0.72,
    notes: [],
    synth: clonePatch(inst.patch),
    mixer: {
      ...makeDefaultMixer(inst.patch.macros.space),
      delaySend: inst.patch.delaySend ?? 0,
      chorusSend: inst.patch.chorus ?? 0,
      drive: inst.patch.drive ?? 0,
    },
    arp: makeDefaultArp(),
  };
  targetState.extraTracks.push(track);
  return track;
}

export function removeExtraTrack(trackId: string, targetState: AppState = state): boolean {
  const idx = targetState.extraTracks.findIndex((t) => t.id === trackId);
  if (idx < 0) return false;
  saveSnapshot(targetState);
  targetState.extraTracks.splice(idx, 1);
  if (Array.isArray(targetState.trackOrder)) {
    const cleaned = targetState.trackOrder.filter((k) => k !== trackId);
    targetState.trackOrder = isDefaultTrackOrder(cleaned, targetState) ? undefined : cleaned;
  }
  if (targetState.soundLabLane === trackId) targetState.soundLabLane = 'melody';
  if (targetState.activePrLane === trackId) targetState.activePrLane = 'melody';
  return true;
}

export function fitTrackNotesToRange(idOrRole: string, pushHistory = true, targetState: AppState = state): number {
  const track = getPitchedTrackById(idOrRole, targetState);
  const inst = getTrackInstrument(idOrRole, targetState);
  let adjusted = 0;
  let saved = false;
  track.notes.forEach((n) => {
    if (n.isRest) return;
    const fitted = fitMidiToRange(n.pitchMidi, inst.range);
    if (fitted !== n.pitchMidi) {
      if (pushHistory && !saved) { saveSnapshot(targetState); saved = true; }
      n.pitchMidi = fitted;
      adjusted++;
    }
  });
  return adjusted;
}

// Chord helpers
export function getChordsForBar(barIdx: number, targetState: AppState = state): ChordEvent[] {
  return targetState.chords
    .filter((c) => c.bar === barIdx)
    .sort((a, b) => (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
}

export function hasActiveChordTrack(s: AppState = state): boolean {
  return !isCoreTrackRemoved('harmony', s) || !isCoreTrackRemoved('bass', s);
}

export function getPrimaryChordForBar(barIdx: number, targetState: AppState = state): ChordEvent | undefined {
  return getChordsForBar(barIdx, targetState)[0];
}

function clearChordSyncedNotesInBar(barIdx: number, targetState: AppState): void {
  const barStart = getBarStartTick(barIdx, targetState);
  const barEnd = barStart + getBarDurationTicks(barIdx, targetState);
  if (!isCoreTrackRemoved('harmony', targetState)) {
    targetState.tracks.harmony.notes = targetState.tracks.harmony.notes.filter((n) => n.startTick < barStart || n.startTick >= barEnd);
  }
  if (!isCoreTrackRemoved('bass', targetState)) {
    targetState.tracks.bass.notes = targetState.tracks.bass.notes.filter((n) => n.startTick < barStart || n.startTick >= barEnd);
  }
}

export function syncBarFromChord(barIdx: number, targetState: AppState = state): void {
  const barChords = getChordsForBar(barIdx, targetState);
  if (!barChords.length) return;
  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  const harmonyActive = !isCoreTrackRemoved('harmony', targetState);
  const bassActive = !isCoreTrackRemoved('bass', targetState);
  if (!harmonyActive && !bassActive) return;

  if (harmonyActive) {
    targetState.tracks.harmony.notes = targetState.tracks.harmony.notes.filter((n) => n.startTick < barStart || n.startTick >= barEnd);
  }
  if (bassActive) {
    targetState.tracks.bass.notes = targetState.tracks.bass.notes.filter((n) => n.startTick < barStart || n.startTick >= barEnd);
  }

  barChords.forEach((chord, ci) => {
    const localStart = Math.max(0, Math.min(barDur - STEP_TICKS, chord.beatOffsetTicks ?? 0));
    const nextLocal = ci < barChords.length - 1
      ? Math.max(localStart + STEP_TICKS, Math.min(barDur, barChords[ci + 1].beatOffsetTicks ?? barDur))
      : barDur;
    const span = Math.max(STEP_TICKS, nextLocal - localStart);
    const absStart = barStart + localStart;

    const pitches = buildChordPitches(chord, 3);
    if (harmonyActive) {
      pitches.forEach((p) => {
        targetState.tracks.harmony.notes.push({ id: uid(), pitchMidi: p, startTick: absStart, durationTicks: span, velocity: 0.68 });
      });
    }

    if (bassActive) {
      const bassMidi = 36 + (((pitches[0] % 12) + 12) % 12);
      if (span >= PPQ * 3) {
        targetState.tracks.bass.notes.push(
          { id: uid(), pitchMidi: bassMidi, startTick: absStart, durationTicks: PPQ * 2, velocity: 0.86 },
          { id: uid(), pitchMidi: bassMidi, startTick: absStart + PPQ * 2, durationTicks: Math.max(PPQ * 0.5, span - PPQ * 2.5), velocity: 0.8 },
          { id: uid(), pitchMidi: bassMidi + 7 <= 55 ? bassMidi + 7 : bassMidi, startTick: absStart + span - PPQ * 0.5, durationTicks: PPQ * 0.5, velocity: 0.72 }
        );
      } else if (span >= PPQ * 2) {
        const half = Math.round(span * 0.65);
        targetState.tracks.bass.notes.push(
          { id: uid(), pitchMidi: bassMidi, startTick: absStart, durationTicks: half, velocity: 0.86 },
          { id: uid(), pitchMidi: bassMidi, startTick: absStart + half, durationTicks: span - half, velocity: 0.76 }
        );
      } else {
        targetState.tracks.bass.notes.push({ id: uid(), pitchMidi: bassMidi, startTick: absStart, durationTicks: span, velocity: 0.85 });
      }
    }
  });
}

export function addChordAtBarBeat(
  barIdx: number,
  beatOffsetTicks: number,
  chordData: Partial<ChordEvent> = {},
  targetState: AppState = state
): ChordEvent {
  saveSnapshot(targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const clampedOff = Math.max(0, Math.min(barDur - STEP_TICKS, beatOffsetTicks));
  const existing = targetState.chords.find((c) => c.bar === barIdx && (c.beatOffsetTicks ?? 0) === clampedOff);
  if (existing) {
    Object.assign(existing, chordData, { bar: barIdx, beatOffsetTicks: clampedOff });
    syncBarFromChord(barIdx, targetState);
    return existing;
  }
  const tpl = getPrimaryChordForBar(barIdx, targetState);
  const created: ChordEvent = {
    id: uid(),
    bar: barIdx,
    beatOffsetTicks: clampedOff,
    root: chordData.root ?? tpl?.root ?? 'C',
    quality: chordData.quality ?? tpl?.quality ?? 'maj',
    voicing: chordData.voicing ?? tpl?.voicing ?? 'close',
    inversion: chordData.inversion ?? tpl?.inversion ?? 0,
    strum: chordData.strum ?? tpl?.strum ?? 18,
    bassNote: chordData.bassNote,
  };
  targetState.chords.push(created);
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
  syncBarFromChord(barIdx, targetState);
  return created;
}

export function removeChordById(chordId: string, targetState: AppState = state): boolean {
  const target = targetState.chords.find((c) => c.id === chordId);
  if (!target) return false;
  saveSnapshot(targetState);
  targetState.chords = targetState.chords.filter((c) => c.id !== chordId);
  if (getChordsForBar(target.bar, targetState).length > 0) {
    syncBarFromChord(target.bar, targetState);
  } else {
    clearChordSyncedNotesInBar(target.bar, targetState);
  }
  return true;
}

export function clearBarChords(barIdx: number, targetState: AppState = state): boolean {
  if (!getChordsForBar(barIdx, targetState).length) return false;
  saveSnapshot(targetState);
  targetState.chords = targetState.chords.filter((c) => c.bar !== barIdx);
  clearChordSyncedNotesInBar(barIdx, targetState);
  return true;
}

export function clearAllChords(targetState: AppState = state): boolean {
  if (!targetState.chords.length) return false;
  saveSnapshot(targetState);
  const bars = new Set(targetState.chords.map((c) => c.bar));
  targetState.chords = [];
  bars.forEach((b) => clearChordSyncedNotesInBar(b, targetState));
  return true;
}

export function clampIndicesAfterResize(s: AppState): void {
  const maxBar = Math.max(0, s.totalBars - 1);
  if (s.selectedChordBar > maxBar) s.selectedChordBar = maxBar;
  if (s.activeBar > maxBar) s.activeBar = maxBar;
  s.sections = s.sections.filter((sec) => sec.bar >= 0 && sec.bar <= maxBar);
  s.dynamics = s.dynamics.filter((d) => d.bar >= 0 && d.bar <= maxBar);
  s.hairpins = s.hairpins.filter((h) => h.startBar <= maxBar).map((h) => ({ ...h, endBar: Math.min(maxBar, h.endBar) }));
  s.textMarks = s.textMarks.filter((t) => t.bar >= 0 && t.bar <= maxBar);
  s.repeatStarts = s.repeatStarts.filter((b) => b >= 0 && b <= maxBar);
  ([s.timeSigChanges, s.keyChanges, s.tempoChanges, s.barlines, s.voltas, s.navMarkers] as Array<Record<number, unknown>>).forEach((rec) => {
    Object.keys(rec).forEach((k) => { if (Number(k) > maxBar) delete rec[Number(k)]; });
  });
}

// Serialization & Undo/Redo
export function serializeState(targetState: AppState = state): string {
  const payload: SerializedProject = {
    version: 3,
    bpm: targetState.bpm,
    keyMode: targetState.keyMode,
    timeSignature: { ...targetState.timeSignature },
    timeSigChanges: { ...targetState.timeSigChanges },
    keyChanges: { ...targetState.keyChanges },
    tempoChanges: { ...targetState.tempoChanges },
    metadata: { ...targetState.metadata },
    dynamics: targetState.dynamics.map((d) => ({ ...d })),
    hairpins: targetState.hairpins.map((h) => ({ ...h })),
    barlines: { ...targetState.barlines },
    repeatStarts: [...targetState.repeatStarts],
    voltas: { ...targetState.voltas },
    navMarkers: { ...targetState.navMarkers },
    textMarks: targetState.textMarks.map((t) => ({ ...t })),
    concertPitch: targetState.concertPitch,
    swing: targetState.swing,
    sidechainDepth: targetState.sidechainDepth,
    activeBlueprint: targetState.activeBlueprint,
    totalBars: getTotalBars(targetState),
    drumKit: targetState.drumKit,
    drumPads: targetState.drumPads ? { ...targetState.drumPads } : undefined,
    automations: targetState.automations ? targetState.automations.map((l) => ({ ...l, points: l.points.map((p) => ({ ...p })) })) : undefined,
    sections: targetState.sections.map((s) => ({ ...s })),
    master: { ...targetState.master },
    chords: targetState.chords,
    tracks: {
      melody: targetState.tracks.melody.notes,
      harmony: targetState.tracks.harmony.notes,
      bass: targetState.tracks.bass.notes,
      rhythm: targetState.tracks.rhythm.notes,
    },
    synths: {
      melody: clonePatch(targetState.tracks.melody.synth),
      harmony: clonePatch(targetState.tracks.harmony.synth),
      bass: clonePatch(targetState.tracks.bass.synth),
    },
    instruments: {
      melody: targetState.tracks.melody.instrumentId,
      harmony: targetState.tracks.harmony.instrumentId,
      bass: targetState.tracks.bass.instrumentId,
    },
    clefs: {
      melody: targetState.tracks.melody.clef,
      harmony: targetState.tracks.harmony.clef,
      bass: targetState.tracks.bass.clef,
    },
    mixers: {
      melody: { ...getTrackMixer(targetState.tracks.melody) },
      harmony: { ...getTrackMixer(targetState.tracks.harmony) },
      bass: { ...getTrackMixer(targetState.tracks.bass) },
      rhythm: { ...getTrackMixer(targetState.tracks.rhythm) },
    },
    arps: {
      melody: { ...getTrackArp(targetState.tracks.melody) },
      harmony: { ...getTrackArp(targetState.tracks.harmony) },
      bass: { ...getTrackArp(targetState.tracks.bass) },
    },
    ...(getTrackCustomName(targetState.tracks.melody) ||
    getTrackCustomName(targetState.tracks.harmony) ||
    getTrackCustomName(targetState.tracks.bass) ||
    getTrackCustomName(targetState.tracks.rhythm)
      ? {
          trackNames: {
            ...(getTrackCustomName(targetState.tracks.melody) ? { melody: getTrackCustomName(targetState.tracks.melody) } : {}),
            ...(getTrackCustomName(targetState.tracks.harmony) ? { harmony: getTrackCustomName(targetState.tracks.harmony) } : {}),
            ...(getTrackCustomName(targetState.tracks.bass) ? { bass: getTrackCustomName(targetState.tracks.bass) } : {}),
            ...(getTrackCustomName(targetState.tracks.rhythm) ? { rhythm: getTrackCustomName(targetState.tracks.rhythm) } : {}),
          },
        }
      : {}),
    extraTracks: targetState.extraTracks.map((t) => ({
      ...t,
      notes: t.notes.map((n) => ({ ...n })),
      synth: clonePatch(t.synth),
      mixer: { ...getTrackMixer(t) },
      arp: { ...getTrackArp(t) },
    })),
    removedTracks: getRemovedCoreTracks(targetState),
    ...(targetState.trackOrder && !isDefaultTrackOrder(targetState.trackOrder, targetState)
      ? { trackOrder: [...targetState.trackOrder] }
      : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function applySerializedProject(data: SerializedProject, targetState: AppState = state): void {
  targetState.bpm = Math.max(40, Math.min(240, Number(data.bpm) || 108));
  targetState.keyMode = SCALES[data.keyMode] ? data.keyMode : 'C Major';
  targetState.timeSignature = normalizeTimeSig(data.timeSignature);
  targetState.timeSigChanges = data.timeSigChanges ? { ...data.timeSigChanges } : {};
  targetState.keyChanges = data.keyChanges ? { ...data.keyChanges } : {};
  targetState.tempoChanges = data.tempoChanges ? { ...data.tempoChanges } : {};
  targetState.metadata = {
    title: data.metadata?.title ?? 'Untitled Composition',
    subtitle: data.metadata?.subtitle ?? '',
    composer: data.metadata?.composer ?? '',
    copyright: data.metadata?.copyright ?? '',
  };
  targetState.dynamics = Array.isArray(data.dynamics) ? data.dynamics.map((d) => ({ ...d, id: d.id || uid() })) : [];
  targetState.hairpins = Array.isArray(data.hairpins) ? data.hairpins.map((h) => ({ ...h, id: h.id || uid() })) : [];
  targetState.barlines = data.barlines ? { ...data.barlines } : {};
  targetState.repeatStarts = Array.isArray(data.repeatStarts) ? [...data.repeatStarts] : [];
  targetState.voltas = data.voltas ? { ...data.voltas } : {};
  targetState.navMarkers = data.navMarkers ? { ...data.navMarkers } : {};
  targetState.textMarks = Array.isArray(data.textMarks) ? data.textMarks.map((t) => ({ ...t, id: t.id || uid() })) : [];
  targetState.concertPitch = data.concertPitch ?? true;
  targetState.swing = Math.max(0, Math.min(60, Number(data.swing) || 0));
  if (typeof data.sidechainDepth === 'number') targetState.sidechainDepth = Math.max(0, Math.min(100, data.sidechainDepth));
  if (data.activeBlueprint) targetState.activeBlueprint = data.activeBlueprint;
  if (data.drumKit) targetState.drumKit = data.drumKit;
  if (data.drumPads) targetState.drumPads = { ...data.drumPads };
  targetState.automations = Array.isArray(data.automations)
    ? data.automations.map((l) => ({ ...l, points: (l.points ?? []).map((p) => ({ ...p })).sort((a, b) => a.tick - b.tick) }))
    : [];
  if (data.master) targetState.master = { ...makeDefaultMaster(), ...data.master };

  targetState.chords = data.chords.slice(0, MAX_BARS * 4).map((c, i) => ({
    ...c,
    id: c.id || uid(),
    bar: typeof c.bar === 'number' ? c.bar : i,
    beatOffsetTicks: typeof c.beatOffsetTicks === 'number' ? c.beatOffsetTicks : 0,
    strum: typeof c.strum === 'number' ? c.strum : 18,
    inversion: typeof c.inversion === 'number' ? c.inversion : 0,
  }));
  const maxChordBar = targetState.chords.length ? Math.max(...targetState.chords.map((c) => c.bar)) + 1 : 4;
  targetState.totalBars = Math.max(1, Math.min(MAX_BARS, data.totalBars || maxChordBar || 4));
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));

  targetState.sections = Array.isArray(data.sections)
    ? data.sections.map((sec) => ({ ...sec, id: sec.id || uid() }))
    : [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }];

  (['melody', 'harmony', 'bass', 'rhythm'] as const).forEach((role) => {
    targetState.tracks[role].notes = data.tracks[role].map((n) => ({ ...n, id: n.id || uid() }));
    targetState.tracks[role].name = normalizeLoadedTrackName(data.trackNames?.[role], LEGACY_CORE_NAMES);
  });

  (['melody', 'harmony', 'bass'] as PitchedRole[]).forEach((role) => {
    const inst = getInstrumentById(data.instruments?.[role] ?? DEFAULT_INSTRUMENT_IDS[role], role);
    targetState.tracks[role].instrumentId = inst.id;
    targetState.tracks[role].sub = inst.name;
    targetState.tracks[role].clef = data.clefs?.[role];
    targetState.tracks[role].mixer = { ...makeDefaultMixer(inst.patch.macros.space), ...(data.mixers?.[role] ?? {}) };
    targetState.tracks[role].arp = { ...makeDefaultArp(), ...(data.arps?.[role] ?? {}) };
    if (data.synths?.[role]) {
      targetState.tracks[role].synth = { ...makeSynthPatch(role), ...clonePatch(data.synths[role]) };
    }
  });
  targetState.tracks.rhythm.mixer = { ...makeDefaultMixer(10), ...(data.mixers?.rhythm ?? {}) };

  targetState.extraTracks = Array.isArray(data.extraTracks)
    ? data.extraTracks.map((t, i) => {
        const inst = getInstrumentById(t.instrumentId, t.role ?? 'melody');
        return {
          ...t,
          id: t.id || `extra-${uid()}`,
          name: normalizeLoadedTrackName(t.name, LEGACY_EXTRA_NAMES),
          sub: inst.name,
          color: t.color || EXTRA_TRACK_COLORS[i % EXTRA_TRACK_COLORS.length],
          notes: (t.notes ?? []).map((n) => ({ ...n, id: n.id || uid() })),
          synth: { ...clonePatch(inst.patch), ...(t.synth ? clonePatch(t.synth) : {}) },
          mixer: { ...makeDefaultMixer(inst.patch.macros.space), ...(t.mixer ?? {}) },
          arp: { ...makeDefaultArp(), ...(t.arp ?? {}) },
        };
      })
    : [];

  targetState.removedTracks = Array.isArray(data.removedTracks)
    ? REMOVABLE_CORE_KEYS.filter((k) => data.removedTracks!.includes(k))
    : [];

  targetState.trackOrder = Array.isArray(data.trackOrder) && !isDefaultTrackOrder(data.trackOrder, targetState)
    ? data.trackOrder.filter((k): k is string => typeof k === 'string')
    : undefined;

  clampIndicesAfterResize(targetState);
  ensureValidActivePitchedLanes(targetState);
}

export function saveSnapshot(targetState: AppState = state): void {
  targetState.history.push(serializeState(targetState));
  if (targetState.history.length > MAX_HISTORY) targetState.history.shift();
  targetState.future = [];
}

function restoreSnapshot(snapshot: string, targetState: AppState = state): void {
  applySerializedProject(JSON.parse(snapshot) as SerializedProject, targetState);
}

export function undo(targetState: AppState = state): boolean {
  if (!targetState.history.length) return false;
  targetState.future.push(serializeState(targetState));
  const prev = targetState.history.pop();
  if (prev) restoreSnapshot(prev, targetState);
  return true;
}

export function redo(targetState: AppState = state): boolean {
  if (!targetState.future.length) return false;
  targetState.history.push(serializeState(targetState));
  const next = targetState.future.pop();
  if (next) restoreSnapshot(next, targetState);
  return true;
}

export function resetToEmptySheet(pushHistory = true, targetState: AppState = state): void {
  if (pushHistory) saveSnapshot(targetState);
  const fresh = createInitialState();
  targetState.bpm = fresh.bpm;
  targetState.keyMode = fresh.keyMode;
  targetState.timeSignature = { ...fresh.timeSignature };
  targetState.timeSigChanges = {};
  targetState.keyChanges = {};
  targetState.tempoChanges = {};
  targetState.metadata = { ...fresh.metadata };
  targetState.dynamics = [];
  targetState.hairpins = [];
  targetState.barlines = {};
  targetState.repeatStarts = [];
  targetState.voltas = {};
  targetState.navMarkers = {};
  targetState.textMarks = [];
  targetState.swing = fresh.swing;
  targetState.totalBars = fresh.totalBars;
  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
  targetState.selectedChordId = undefined;
  targetState.sections = [];
  targetState.chords = [];
  targetState.tracks = fresh.tracks;
  targetState.extraTracks = [];
  targetState.removedTracks = [];
  targetState.trackOrder = undefined;
  targetState.master = fresh.master;
  targetState.drumKit = fresh.drumKit;
  targetState.sidechainDepth = fresh.sidechainDepth;
  ensureValidActivePitchedLanes(targetState);
}

export function loadBlueprintIntoState(name: BlueprintName, pushHistory = true, targetState: AppState = state): void {
  if (pushHistory) saveSnapshot(targetState);
  const bp = buildBlueprint(name);
  targetState.activeBlueprint = name;
  targetState.removedTracks = [];
  targetState.trackOrder = undefined;
  targetState.bpm = bp.bpm;
  targetState.keyMode = bp.keyMode;
  targetState.timeSignature = { ...DEFAULT_TIME_SIG };
  targetState.timeSigChanges = {};
  targetState.keyChanges = {};
  targetState.tempoChanges = {};
  targetState.dynamics = [];
  targetState.hairpins = [];
  targetState.barlines = {};
  targetState.repeatStarts = [];
  targetState.voltas = {};
  targetState.navMarkers = {};
  targetState.textMarks = [];
  targetState.metadata = { title: bp.label, subtitle: '', composer: '', copyright: '' };
  targetState.totalBars = bp.chords.length;
  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
  targetState.sections = [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }];
  targetState.chords = bp.chords.map((c) => ({ ...c, beatOffsetTicks: 0 }));
  targetState.tracks.melody.notes = bp.melody;
  targetState.tracks.rhythm.notes = bp.rhythm;
  targetState.extraTracks.forEach((t) => { t.notes = []; });
  for (let b = 0; b < bp.chords.length; b++) syncBarFromChord(b, targetState);
}

export function persistToLocalStorage(): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeState(state));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function restoreFromLocalStorage(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as SerializedProject;
    if (!parsed || !Array.isArray(parsed.chords) || !parsed.tracks) return false;
    applySerializedProject(parsed, state);
    const repaired = repairAllPitchedBars(state, { fillGapsWithRests: true });
    if (repaired.packed > 0 || repaired.restsAdded > 0) persistToLocalStorage();
    return true;
  } catch {
    return false;
  }
}
