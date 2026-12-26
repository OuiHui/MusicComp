import {
  CHORD_PROGRESSIONS,
  EXTRA_TRACK_COLORS,
  MAX_BARS,
  MAX_EXTRA_TRACKS,
  PPQ,
  SCALES,
  STEP_TICKS,
  makeSynthPatch,
} from './constants';
import { buildBlueprint } from './blueprints';
import {
  generateEuclideanPattern,
  makeDefaultArp,
  makeDefaultMaster,
  makeDefaultMixer,
} from './grooves';
import { DEFAULT_INSTRUMENT_IDS, fitMidiToRange, getInstrumentById } from './instruments';
import {
  DEFAULT_TIME_SIG,
  getBarAtTick,
  getBarCount,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getSongTotalTicks,
  normalizeTimeSig,
  timeSigEquals,
} from './meter';
import {
  applyAccidentalToMidi,
  buildChordPitches,
  getShortestRootShift,
  isPitchInKey,
  mapChordBetweenKeys,
  mapMidiBetweenKeys,
  moveMidiByScaleSteps,
  toggleEnharmonicOfNote,
  transposeRootName,
  uid,
} from './theory';
import type {
  AccidentalType,
  AppState,
  ArpConfig,
  ArticulationType,
  BarlineType,
  BlueprintName,
  ChannelMixer,
  ChordEvent,
  ClefType,
  DrumPadConfig,
  DynamicLevel,
  HairpinType,
  InstrumentDef,
  LinterIssue,
  NavMarker,
  NoteEvent,
  OrnamentType,
  PitchedRole,
  PitchedTrack,
  SerializedProject,
  SynthPatch,
  TimeSignature,
  Track,
  TrackRole,
} from './types';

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
    metadata: {
      title: 'Untitled Composition',
      subtitle: '',
      composer: '',
      copyright: '',
    },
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
    loopEnabled: false,
    loopStartBar: 0,
    loopEndBar: 3,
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
    mentorOverlay: true,
    soundLabLane: 'melody',
    sidechainDepth: 35,
    sections: [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }],
    master: makeDefaultMaster(),
    chords: [],
    tracks: {
      melody: {
        role: 'melody', id: 'melody', name: 'MELODY', sub: 'Warm Electric Piano',
        instrumentId: DEFAULT_INSTRUMENT_IDS.melody, color: '#5A9BD4',
        muted: false, solo: false, volume: 0.85, notes: [],
        synth: makeSynthPatch('melody'), mixer: makeDefaultMixer(28), arp: makeDefaultArp(),
      },
      harmony: {
        role: 'harmony', id: 'harmony', name: 'HARMONY', sub: 'Warm Synth Pad',
        instrumentId: DEFAULT_INSTRUMENT_IDS.harmony, color: '#E5A23A',
        muted: false, solo: false, volume: 0.62, notes: [],
        synth: makeSynthPatch('harmony'), mixer: makeDefaultMixer(42), arp: makeDefaultArp(),
      },
      bass: {
        role: 'bass', id: 'bass', name: 'BASS', sub: 'Classic Synth Bass',
        instrumentId: DEFAULT_INSTRUMENT_IDS.bass, color: '#4FA88B',
        muted: false, solo: false, volume: 0.82, notes: [],
        synth: makeSynthPatch('bass'), mixer: makeDefaultMixer(8), arp: makeDefaultArp(),
      },
      rhythm: {
        role: 'rhythm', name: 'DRUMS', sub: 'Beat Kit',
        muted: false, solo: false, volume: 0.85, notes: [],
        mixer: makeDefaultMixer(10),
      },
    },
    extraTracks: [],
    history: [],
    future: [],
  };
}

export const state: AppState = createInitialState();

// =========================================================================
// DYNAMIC LENGTH, METER & TRACK HELPERS
// =========================================================================

export function getTotalBars(s: AppState = state): number {
  return getBarCount(s);
}

export function getTotalTicks(s: AppState = state): number {
  return getSongTotalTicks(s);
}

export function getTotalSteps(s: AppState = state): number {
  return Math.max(1, Math.round(getSongTotalTicks(s) / STEP_TICKS));
}

export function getLoopRange(s: AppState = state): { startBar: number; endBar: number } {
  const maxBar = getTotalBars(s) - 1;
  if (!s.loopEnabled) return { startBar: 0, endBar: maxBar };
  const startBar = Math.max(0, Math.min(maxBar, s.loopStartBar));
  const endBar = Math.max(startBar, Math.min(maxBar, s.loopEndBar));
  return { startBar, endBar };
}

export function getAllPitchedTracks(s: AppState = state): PitchedTrack[] {
  return [s.tracks.melody, s.tracks.harmony, s.tracks.bass, ...(s.extraTracks ?? [])];
}

export function getAllTracks(s: AppState = state): Track[] {
  return [...getAllPitchedTracks(s), s.tracks.rhythm];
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
  if (track.role === 'bass') return 'bass';
  return 'treble';
}

export function setTrackClef(trackId: string, clef: ClefType, targetState: AppState = state): void {
  if (trackId === 'rhythm') return;
  saveSnapshot(targetState);
  getPitchedTrackById(trackId, targetState).clef = clef;
}

export function renameTrack(trackId: string, name: string, targetState: AppState = state): void {
  const clean = name.trim().slice(0, 18);
  if (!clean) return;
  saveSnapshot(targetState);
  const track = trackId === 'rhythm' ? targetState.tracks.rhythm : getPitchedTrackById(trackId, targetState);
  track.name = clean.toUpperCase();
}

export function getDrumPadConfig(midi: number, s: AppState = state): DrumPadConfig {
  const existing = s.drumPads?.[midi];
  if (existing) return existing;
  return { pitch: 0, decay: 1.0, tone: 1.0, drive: 0, gain: 1.0 };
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
  track.synth = clonePatch(inst.patch);
  const mixer = getTrackMixer(track);
  mixer.reverbSend = inst.patch.macros.space;
  mixer.delaySend = inst.patch.delaySend ?? 0;
  mixer.chorusSend = inst.patch.chorus ?? 0;
  mixer.drive = inst.patch.drive ?? 0;
  return inst;
}

export function addExtraTrack(
  instrumentId = 'violin',
  customName?: string,
  targetState: AppState = state
): PitchedTrack | null {
  if (targetState.extraTracks.length >= MAX_EXTRA_TRACKS) return null;
  saveSnapshot(targetState);
  const inst = getInstrumentById(instrumentId, 'melody');
  const idx = targetState.extraTracks.length;
  const color = EXTRA_TRACK_COLORS[idx % EXTRA_TRACK_COLORS.length];
  const role: PitchedRole = inst.recommendedRoles[0] ?? 'melody';
  const trackId = `extra-${uid()}`;
  const track: PitchedTrack = {
    role,
    id: trackId,
    name: (customName ?? `LAYER ${idx + 1}`).toUpperCase(),
    sub: inst.name,
    instrumentId: inst.id,
    color,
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
  if (targetState.soundLabLane === trackId) targetState.soundLabLane = 'melody';
  if (targetState.activePrLane === trackId) targetState.activePrLane = 'melody';
  return true;
}

export function fitTrackNotesToRange(
  idOrRole: string,
  pushHistory = true,
  targetState: AppState = state
): number {
  const track = getPitchedTrackById(idOrRole, targetState);
  const inst = getTrackInstrument(idOrRole, targetState);
  let adjusted = 0;
  let saved = false;
  track.notes.forEach((n) => {
    if (n.isRest) return;
    const fitted = fitMidiToRange(n.pitchMidi, inst.range);
    if (fitted !== n.pitchMidi) {
      if (pushHistory && !saved) {
        saveSnapshot(targetState);
        saved = true;
      }
      n.pitchMidi = fitted;
      adjusted++;
    }
  });
  return adjusted;
}

// =========================================================================
// CHORD HELPERS (SUPPORTS MULTIPLE CHORDS PER BAR + SLASH BASS)
// =========================================================================

export function getChordsForBar(barIdx: number, targetState: AppState = state): ChordEvent[] {
  return targetState.chords
    .filter((c) => c.bar === barIdx)
    .sort((a, b) => (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
}

export function getPrimaryChordForBar(barIdx: number, targetState: AppState = state): ChordEvent | undefined {
  return getChordsForBar(barIdx, targetState)[0] ?? targetState.chords[barIdx];
}

export function syncBarFromChord(barIdx: number, targetState: AppState = state): void {
  const barChords = getChordsForBar(barIdx, targetState);
  if (!barChords.length) return;
  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  targetState.tracks.harmony.notes = targetState.tracks.harmony.notes.filter(
    (n) => n.startTick < barStart || n.startTick >= barEnd
  );
  targetState.tracks.bass.notes = targetState.tracks.bass.notes.filter(
    (n) => n.startTick < barStart || n.startTick >= barEnd
  );

  barChords.forEach((chord, ci) => {
    const localStart = Math.max(0, Math.min(barDur - STEP_TICKS, chord.beatOffsetTicks ?? 0));
    const nextLocal = ci < barChords.length - 1
      ? Math.max(localStart + STEP_TICKS, Math.min(barDur, barChords[ci + 1].beatOffsetTicks ?? barDur))
      : barDur;
    const span = Math.max(STEP_TICKS, nextLocal - localStart);
    const absStart = barStart + localStart;

    const pitches = buildChordPitches(chord, 3);
    pitches.forEach((p) => {
      targetState.tracks.harmony.notes.push({
        id: uid(),
        pitchMidi: p,
        startTick: absStart,
        durationTicks: span,
        velocity: 0.68,
      });
    });

    const bassMidi = 36 + (((pitches[0] % 12) + 12) % 12);
    if (span >= PPQ * 3) {
      targetState.tracks.bass.notes.push(
        { id: uid(), pitchMidi: bassMidi, startTick: absStart, durationTicks: PPQ * 2, velocity: 0.86 },
        { id: uid(), pitchMidi: bassMidi, startTick: absStart + PPQ * 2, durationTicks: Math.max(PPQ * 0.5, span - PPQ * 2.5), velocity: 0.8 },
        {
          id: uid(),
          pitchMidi: bassMidi + 7 <= 55 ? bassMidi + 7 : bassMidi,
          startTick: absStart + span - PPQ * 0.5,
          durationTicks: PPQ * 0.5,
          velocity: 0.72,
        }
      );
    } else if (span >= PPQ * 2) {
      targetState.tracks.bass.notes.push(
        { id: uid(), pitchMidi: bassMidi, startTick: absStart, durationTicks: Math.round(span * 0.65), velocity: 0.86 },
        { id: uid(), pitchMidi: bassMidi, startTick: absStart + Math.round(span * 0.65), durationTicks: span - Math.round(span * 0.65), velocity: 0.76 }
      );
    } else {
      targetState.tracks.bass.notes.push({
        id: uid(),
        pitchMidi: bassMidi,
        startTick: absStart,
        durationTicks: span,
        velocity: 0.85,
      });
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
  const barChords = getChordsForBar(target.bar, targetState);
  if (barChords.length <= 1) return false; // Always keep at least 1 chord per bar
  saveSnapshot(targetState);
  targetState.chords = targetState.chords.filter((c) => c.id !== chordId);
  syncBarFromChord(target.bar, targetState);
  return true;
}

// =========================================================================
// TIME SIGNATURE, KEY CHANGE, TEMPO CHANGE, MARKINGS & BARLINES
// =========================================================================

/** Helper: snapshot note bar indices + tick-within-bar so meter changes keep notes in their bars! */
function captureBarRelativeNotes(s: AppState): Array<{ track: Track; note: NoteEvent; bar: number; tickInBar: number }> {
  const total = getTotalBars(s);
  const barStarts: number[] = [];
  for (let b = 0; b < total; b++) barStarts.push(getBarStartTick(b, s));
  const out: Array<{ track: Track; note: NoteEvent; bar: number; tickInBar: number }> = [];
  getAllTracks(s).forEach((track) => {
    track.notes.forEach((note) => {
      const bar = getBarAtTick(note.startTick, s);
      const tickInBar = Math.max(0, note.startTick - barStarts[bar]);
      out.push({ track, note, bar, tickInBar });
    });
  });
  return out;
}

function reapplyBarRelativeNotes(
  captured: Array<{ track: Track; note: NoteEvent; bar: number; tickInBar: number }>,
  s: AppState
): void {
  const total = getTotalBars(s);
  captured.forEach(({ note, bar, tickInBar }) => {
    const safeBar = Math.max(0, Math.min(total - 1, bar));
    const barStart = getBarStartTick(safeBar, s);
    const barDur = getBarDurationTicks(safeBar, s);
    const localTick = Math.min(Math.max(0, barDur - 60), tickInBar);
    note.startTick = barStart + localTick;
    // Clamp chord/bass pads gracefully if bar shrank
    if (tickInBar === 0 && note.durationTicks > barDur && !note.tied) {
      note.durationTicks = barDur;
    }
  });
}

export function setTimeSignature(
  ts: TimeSignature,
  barIdx?: number,
  targetState: AppState = state
): void {
  const nextTs = normalizeTimeSig(ts);
  saveSnapshot(targetState);
  const captured = captureBarRelativeNotes(targetState);

  if (barIdx === undefined || barIdx <= 0) {
    targetState.timeSignature = nextTs;
    delete targetState.timeSigChanges[0];
  } else {
    const prevEffective = getBarTimeSig(barIdx - 1, targetState);
    if (timeSigEquals(prevEffective, nextTs)) {
      delete targetState.timeSigChanges[barIdx];
    } else {
      targetState.timeSigChanges[barIdx] = nextTs;
    }
  }

  reapplyBarRelativeNotes(captured, targetState);

  // Re-sync harmony/bass chords for affected bars so chord pads fill new bar lengths cleanly
  const total = getTotalBars(targetState);
  const startSync = barIdx === undefined || barIdx <= 0 ? 0 : barIdx;
  for (let b = startSync; b < total; b++) {
    const oldHarm = targetState.tracks.harmony.notes;
    const bs = getBarStartTick(b, targetState);
    const be = bs + getBarDurationTicks(b, targetState);
    const barHarm = oldHarm.filter((n) => n.startTick >= bs && n.startTick < be);
    if (barHarm.length > 0 && barHarm.every((n) => n.startTick === bs)) {
      syncBarFromChord(b, targetState);
    }
  }
}

export function clearTimeSigChange(barIdx: number, targetState: AppState = state): void {
  if (!targetState.timeSigChanges[barIdx]) return;
  saveSnapshot(targetState);
  const captured = captureBarRelativeNotes(targetState);
  delete targetState.timeSigChanges[barIdx];
  reapplyBarRelativeNotes(captured, targetState);
}

export function setKeySignatureChange(barIdx: number, keyMode: string | null, targetState: AppState = state): void {
  if (barIdx <= 0) {
    if (keyMode && SCALES[keyMode]) changeProjectKey(keyMode, targetState);
    return;
  }
  saveSnapshot(targetState);
  if (!keyMode || !SCALES[keyMode]) {
    delete targetState.keyChanges[barIdx];
  } else if (getBarKeyMode(barIdx - 1, targetState) === keyMode) {
    delete targetState.keyChanges[barIdx];
  } else {
    targetState.keyChanges[barIdx] = keyMode;
  }
}

export function setTempoChange(
  barIdx: number,
  bpm: number | null,
  label?: string,
  ramp?: 'rit' | 'accel',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  if (bpm === null) {
    delete targetState.tempoChanges[barIdx];
    return;
  }
  const safe = Math.max(40, Math.min(240, Math.round(bpm)));
  if (barIdx <= 0 && !label && !ramp) {
    targetState.bpm = safe;
    delete targetState.tempoChanges[0];
    return;
  }
  targetState.tempoChanges[barIdx] = { bpm: safe, label: label?.trim() || undefined, ramp };
}

export function setBarline(barIdx: number, barline: BarlineType, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barline === 'single') delete targetState.barlines[barIdx];
  else targetState.barlines[barIdx] = barline;
}

export function toggleRepeatStart(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const idx = targetState.repeatStarts.indexOf(barIdx);
  if (idx >= 0) targetState.repeatStarts.splice(idx, 1);
  else targetState.repeatStarts.push(barIdx);
}

export function setVolta(barIdx: number, volta: 1 | 2 | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (volta === null) delete targetState.voltas[barIdx];
  else targetState.voltas[barIdx] = volta;
}

export function setNavMarker(barIdx: number, marker: NavMarker | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (marker === null) delete targetState.navMarkers[barIdx];
  else targetState.navMarkers[barIdx] = marker;
}

export function addDynamicMark(
  bar: number,
  beat: number,
  level: DynamicLevel,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  const existing = targetState.dynamics.find(
    (d) => d.bar === bar && Math.abs(d.beat - beat) < 0.01 && d.trackKey === trackKey
  );
  if (existing) existing.level = level;
  else targetState.dynamics.push({ id: uid(), bar, beat, trackKey, level });
}

export function removeDynamicMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.dynamics = targetState.dynamics.filter((d) => d.id !== id);
}

export function addHairpin(
  startBar: number,
  startBeat: number,
  endBar: number,
  endBeat: number,
  type: HairpinType,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  targetState.hairpins.push({
    id: uid(),
    startBar: Math.max(0, startBar),
    startBeat: Math.max(0, startBeat),
    endBar: Math.max(startBar, endBar),
    endBeat: Math.max(0, endBeat),
    trackKey,
    type,
  });
}

export function removeHairpin(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.hairpins = targetState.hairpins.filter((h) => h.id !== id);
}

export function addTextMark(
  bar: number,
  beat: number,
  text: string,
  kind: 'expression' | 'rehearsal',
  targetState: AppState = state
): void {
  const clean = text.trim().slice(0, 32);
  if (!clean) return;
  saveSnapshot(targetState);
  targetState.textMarks.push({ id: uid(), bar, beat, text: clean, kind });
}

export function removeTextMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.textMarks = targetState.textMarks.filter((t) => t.id !== id);
}

// =========================================================================
// ARRANGEMENT & MULTI-BAR OPERATIONS (INSERT / DELETE / CLEAR / DUP / BUILD)
// =========================================================================

function clampIndicesAfterResize(s: AppState): void {
  const maxBar = Math.max(0, s.totalBars - 1);
  if (s.selectedChordBar > maxBar) s.selectedChordBar = maxBar;
  if (s.activeBar > maxBar) s.activeBar = maxBar;
  s.loopStartBar = Math.max(0, Math.min(maxBar, s.loopStartBar));
  s.loopEndBar = Math.max(s.loopStartBar, Math.min(maxBar, s.loopEndBar));
  s.sections = s.sections.filter((sec) => sec.bar >= 0 && sec.bar <= maxBar);
  s.dynamics = s.dynamics.filter((d) => d.bar >= 0 && d.bar <= maxBar);
  s.hairpins = s.hairpins.filter((h) => h.startBar <= maxBar).map((h) => ({ ...h, endBar: Math.min(maxBar, h.endBar) }));
  s.textMarks = s.textMarks.filter((t) => t.bar >= 0 && t.bar <= maxBar);
  s.repeatStarts = s.repeatStarts.filter((b) => b >= 0 && b <= maxBar);
  ([s.timeSigChanges, s.keyChanges, s.tempoChanges, s.barlines, s.voltas, s.navMarkers] as Array<Record<number, unknown>>).forEach((rec) => {
    Object.keys(rec).forEach((k) => {
      if (Number(k) > maxBar) delete rec[Number(k)];
    });
  });
}

function shiftRecordKeysFromBar<T>(rec: Record<number, T>, fromBar: number, delta: number): Record<number, T> {
  const out: Record<number, T> = {};
  Object.entries(rec).forEach(([k, v]) => {
    const b = Number(k);
    if (b >= fromBar) {
      const nb = b + delta;
      if (nb >= fromBar && nb >= 0) out[nb] = v;
    } else {
      out[b] = v;
    }
  });
  return out;
}

export function addBars(count = 1, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  const actual = Math.min(count, MAX_BARS - current);
  if (actual <= 0) return 0;
  saveSnapshot(targetState);

  for (let i = 0; i < actual; i++) {
    const newBarIdx = targetState.totalBars;
    const template = getPrimaryChordForBar(Math.max(0, newBarIdx - 1), targetState);
    targetState.chords.push({
      id: uid(),
      bar: newBarIdx,
      beatOffsetTicks: 0,
      root: template?.root ?? 'C',
      quality: template?.quality ?? 'maj',
      voicing: template?.voicing ?? 'close',
      inversion: template?.inversion ?? 0,
      strum: template?.strum ?? 18,
    });
    targetState.totalBars = newBarIdx + 1;
    syncBarFromChord(newBarIdx, targetState);
  }
  if (!targetState.loopEnabled) {
    targetState.loopEndBar = targetState.totalBars - 1;
  }
  return actual;
}

export function insertBarAt(barIdx: number, targetState: AppState = state): boolean {
  const current = getTotalBars(targetState);
  if (current >= MAX_BARS) return false;
  saveSnapshot(targetState);
  const idx = Math.max(0, Math.min(current, barIdx));
  const insertStart = getBarStartTick(idx, targetState);
  const insertDur = getBarDurationTicks(Math.max(0, idx - 1), targetState);

  getAllTracks(targetState).forEach((t) => {
    t.notes.forEach((n) => {
      if (n.startTick >= insertStart) n.startTick += insertDur;
    });
  });

  targetState.chords.forEach((c) => {
    if (c.bar >= idx) c.bar += 1;
  });
  const tpl = getPrimaryChordForBar(Math.max(0, idx - 1), targetState);
  targetState.chords.push({
    id: uid(),
    bar: idx,
    beatOffsetTicks: 0,
    root: tpl?.root ?? 'C',
    quality: tpl?.quality ?? 'maj',
    voicing: tpl?.voicing ?? 'close',
    inversion: tpl?.inversion ?? 0,
    strum: tpl?.strum ?? 18,
  });
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));

  targetState.sections.forEach((s) => { if (s.bar >= idx) s.bar += 1; });
  targetState.dynamics.forEach((d) => { if (d.bar >= idx) d.bar += 1; });
  targetState.hairpins.forEach((h) => {
    if (h.startBar >= idx) h.startBar += 1;
    if (h.endBar >= idx) h.endBar += 1;
  });
  targetState.textMarks.forEach((t) => { if (t.bar >= idx) t.bar += 1; });
  targetState.repeatStarts = targetState.repeatStarts.map((b) => (b >= idx ? b + 1 : b));
  targetState.timeSigChanges = shiftRecordKeysFromBar(targetState.timeSigChanges, idx, 1);
  targetState.keyChanges = shiftRecordKeysFromBar(targetState.keyChanges, idx, 1);
  targetState.tempoChanges = shiftRecordKeysFromBar(targetState.tempoChanges, idx, 1);
  targetState.barlines = shiftRecordKeysFromBar(targetState.barlines, idx, 1);
  targetState.voltas = shiftRecordKeysFromBar(targetState.voltas, idx, 1);
  targetState.navMarkers = shiftRecordKeysFromBar(targetState.navMarkers, idx, 1);

  targetState.totalBars = current + 1;
  syncBarFromChord(idx, targetState);
  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return true;
}

export function deleteBarAt(barIdx: number, targetState: AppState = state): boolean {
  const current = getTotalBars(targetState);
  if (current <= 1 || barIdx < 0 || barIdx >= current) return false;
  saveSnapshot(targetState);

  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes
      .filter((n) => n.startTick < barStart || n.startTick >= barEnd)
      .map((n) => (n.startTick >= barEnd ? { ...n, startTick: n.startTick - barDur } : n));
  });

  targetState.chords = targetState.chords
    .filter((c) => c.bar !== barIdx)
    .map((c) => (c.bar > barIdx ? { ...c, bar: c.bar - 1 } : c));

  targetState.sections = targetState.sections.filter((s) => s.bar !== barIdx).map((s) => (s.bar > barIdx ? { ...s, bar: s.bar - 1 } : s));
  targetState.dynamics = targetState.dynamics.filter((d) => d.bar !== barIdx).map((d) => (d.bar > barIdx ? { ...d, bar: d.bar - 1 } : d));
  targetState.hairpins = targetState.hairpins
    .filter((h) => !(h.startBar === barIdx && h.endBar === barIdx))
    .map((h) => ({
      ...h,
      startBar: h.startBar > barIdx ? h.startBar - 1 : h.startBar,
      endBar: h.endBar >= barIdx ? Math.max(0, h.endBar - 1) : h.endBar,
    }));
  targetState.textMarks = targetState.textMarks.filter((t) => t.bar !== barIdx).map((t) => (t.bar > barIdx ? { ...t, bar: t.bar - 1 } : t));
  targetState.repeatStarts = targetState.repeatStarts.filter((b) => b !== barIdx).map((b) => (b > barIdx ? b - 1 : b));
  targetState.timeSigChanges = shiftRecordKeysFromBar(targetState.timeSigChanges, barIdx + 1, -1);
  targetState.keyChanges = shiftRecordKeysFromBar(targetState.keyChanges, barIdx + 1, -1);
  targetState.tempoChanges = shiftRecordKeysFromBar(targetState.tempoChanges, barIdx + 1, -1);
  targetState.barlines = shiftRecordKeysFromBar(targetState.barlines, barIdx + 1, -1);
  targetState.voltas = shiftRecordKeysFromBar(targetState.voltas, barIdx + 1, -1);
  targetState.navMarkers = shiftRecordKeysFromBar(targetState.navMarkers, barIdx + 1, -1);

  targetState.totalBars = current - 1;
  clampIndicesAfterResize(targetState);
  return true;
}

export function clearBar(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes.filter((n) => n.startTick < start || n.startTick >= end);
  });
}

export function removeLastBars(count = 1, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  const nextBars = Math.max(1, current - count);
  const removed = current - nextBars;
  if (removed <= 0) return 0;
  saveSnapshot(targetState);

  const limitTick = getBarStartTick(nextBars, targetState);
  targetState.totalBars = nextBars;
  targetState.chords = targetState.chords.filter((c) => c.bar < nextBars);
  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes.filter((n) => n.startTick < limitTick);
  });
  clampIndicesAfterResize(targetState);
  return removed;
}

export function duplicateBarRange(
  startBar: number,
  endBar: number,
  targetState: AppState = state
): number {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, startBar));
  const eB = Math.max(sB, Math.min(total - 1, endBar));
  const span = eB - sB + 1;
  const available = MAX_BARS - total;
  const copyCount = Math.min(span, available);
  if (copyCount <= 0) return 0;

  saveSnapshot(targetState);
  const destStartBar = total;
  const srcTickStart = getBarStartTick(sB, targetState);
  const srcTickEnd = getBarStartTick(sB + copyCount, targetState);
  const destTickStart = getSongTotalTicks(targetState);
  const tickOffset = destTickStart - srcTickStart;

  for (let i = 0; i < copyCount; i++) {
    const srcBar = sB + i;
    const destBar = destStartBar + i;
    const srcTs = getBarTimeSig(srcBar, targetState);
    const prevDestTs = getBarTimeSig(destBar - 1, targetState);
    if (!timeSigEquals(srcTs, prevDestTs)) {
      targetState.timeSigChanges[destBar] = { ...srcTs };
    }
    const barChords = getChordsForBar(srcBar, targetState);
    if (barChords.length) {
      barChords.forEach((sc) => {
        targetState.chords.push({ ...sc, id: uid(), bar: destBar });
      });
    } else {
      targetState.chords.push({
        id: uid(), bar: destBar, beatOffsetTicks: 0, root: 'C', quality: 'maj', voicing: 'close', inversion: 0, strum: 18,
      });
    }
  }

  getAllTracks(targetState).forEach((t) => {
    const clones: NoteEvent[] = t.notes
      .filter((n) => n.startTick >= srcTickStart && n.startTick < srcTickEnd)
      .map((n) => ({ ...n, id: uid(), startTick: n.startTick + tickOffset }));
    t.notes.push(...clones);
  });

  const copiedSections = targetState.sections
    .filter((sec) => sec.bar >= sB && sec.bar < sB + copyCount)
    .map((sec) => ({ ...sec, id: uid(), bar: destStartBar + (sec.bar - sB) }));
  targetState.sections.push(...copiedSections);

  targetState.totalBars = total + copyCount;
  if (!targetState.loopEnabled) {
    targetState.loopEndBar = targetState.totalBars - 1;
  }
  return copyCount;
}

export function setLoopRange(
  startBar: number,
  endBar: number,
  enabled: boolean,
  targetState: AppState = state
): void {
  const maxBar = Math.max(0, getTotalBars(targetState) - 1);
  const sB = Math.max(0, Math.min(maxBar, startBar));
  const eB = Math.max(sB, Math.min(maxBar, endBar));
  targetState.loopStartBar = sB;
  targetState.loopEndBar = eB;
  targetState.loopEnabled = enabled;
}

export function setSectionAtBar(bar: number, name: string, color: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const existing = targetState.sections.find((sec) => sec.bar === bar);
  if (existing) {
    existing.name = name;
    existing.color = color;
  } else {
    targetState.sections.push({ id: uid(), name, bar, color });
    targetState.sections.sort((a, b) => a.bar - b.bar);
  }
}

export function removeSectionAtBar(bar: number, targetState: AppState = state): void {
  if (!targetState.sections.some((sec) => sec.bar === bar)) return;
  saveSnapshot(targetState);
  targetState.sections = targetState.sections.filter((sec) => sec.bar !== bar);
}

export function buildFullSongArrangement(targetState: AppState = state): void {
  saveSnapshot(targetState);
  const baseBars = Math.min(4, getTotalBars(targetState));
  const srcTickEnd = getBarStartTick(baseBars, targetState);

  const baseChords = Array.from({ length: baseBars }, (_, i) => getPrimaryChordForBar(i, targetState));
  const baseNotes = new Map<string, NoteEvent[]>();
  getAllTracks(targetState).forEach((t) => {
    baseNotes.set(
      getTrackKey(t),
      t.notes.filter((n) => n.startTick < srcTickEnd).map((n) => ({ ...n }))
    );
  });

  targetState.chords = [];
  targetState.timeSigChanges = {};
  getAllTracks(targetState).forEach((t) => {
    t.notes = [];
  });
  targetState.totalBars = 16;

  const sections = [
    { name: 'Intro', bar: 0, color: '#5A9BD4', energy: 0.55, octaveLift: 0, sparse: true },
    { name: 'Verse', bar: 4, color: '#4FA88B', energy: 0.85, octaveLift: 0, sparse: false },
    { name: 'Chorus', bar: 8, color: '#E05A3A', energy: 1.0, octaveLift: 12, sparse: false },
    { name: 'Bridge', bar: 12, color: '#E5A23A', energy: 0.72, octaveLift: 0, sparse: true },
  ];

  targetState.sections = sections.map((sec) => ({ id: uid(), name: sec.name, bar: sec.bar, color: sec.color }));

  sections.forEach((sec) => {
    for (let i = 0; i < 4; i++) {
      const destBar = sec.bar + i;
      const src = baseChords[i % baseChords.length];
      targetState.chords.push({
        id: uid(),
        bar: destBar,
        beatOffsetTicks: 0,
        root: src?.root ?? 'C',
        quality: src?.quality ?? 'maj',
        voicing: sec.name === 'Chorus' ? 'spread' : sec.name === 'Intro' ? 'open' : (src?.voicing ?? 'close'),
        inversion: src?.inversion ?? 0,
        strum: src?.strum ?? 18,
      });
    }

    const tickOffset = getBarStartTick(sec.bar, targetState);
    getAllTracks(targetState).forEach((t) => {
      const srcList = baseNotes.get(getTrackKey(t)) ?? [];
      srcList.forEach((n) => {
        if (sec.sparse && t.role === 'rhythm' && n.pitchMidi !== 42 && n.pitchMidi !== 36 && n.pitchMidi !== 37) return;
        if (sec.sparse && t.role === 'melody' && sec.name === 'Intro') return;
        const pitch = t.role === 'melody' ? Math.min(96, n.pitchMidi + sec.octaveLift) : n.pitchMidi;
        t.notes.push({
          ...n,
          id: uid(),
          pitchMidi: pitch,
          startTick: n.startTick + tickOffset,
          velocity: +Math.max(0.2, Math.min(1, n.velocity * sec.energy)).toFixed(2),
        });
      });
    });

    if (sec.name === 'Chorus' || sec.name === 'Intro') {
      for (let i = 0; i < 4; i++) syncBarFromChord(sec.bar + i, targetState);
    }
  });

  targetState.loopEnabled = false;
  targetState.loopStartBar = 0;
  targetState.loopEndBar = 15;
  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
}

// =========================================================================
// BAR & NOTE CLIPBOARD
// =========================================================================

let barClipboard: { chords: ChordEvent[]; notesByTrack: Record<string, NoteEvent[]> } | null = null;
let noteClipboard: Array<{ trackKey: string; note: NoteEvent; relTick: number }> = [];

export function hasNoteClipboard(): boolean {
  return noteClipboard.length > 0;
}

export function copyBar(barIdx: number, targetState: AppState = state): boolean {
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  const chords = getChordsForBar(barIdx, targetState).map((c) => ({ ...c }));
  const notesByTrack: Record<string, NoteEvent[]> = {};
  getAllTracks(targetState).forEach((t) => {
    notesByTrack[getTrackKey(t)] = t.notes
      .filter((n) => n.startTick >= start && n.startTick < end)
      .map((n) => ({ ...n, startTick: n.startTick - start }));
  });
  barClipboard = { chords, notesByTrack };
  return true;
}

export function pasteBar(barIdx: number, targetState: AppState = state): boolean {
  if (!barClipboard || barIdx < 0 || barIdx >= getTotalBars(targetState)) return false;
  saveSnapshot(targetState);
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  if (barClipboard.chords.length) {
    targetState.chords = targetState.chords.filter((c) => c.bar !== barIdx);
    barClipboard.chords.forEach((c) => targetState.chords.push({ ...c, id: uid(), bar: barIdx }));
    targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
  }
  getAllTracks(targetState).forEach((t) => {
    const key = getTrackKey(t);
    t.notes = t.notes.filter((n) => n.startTick < start || n.startTick >= end);
    (barClipboard!.notesByTrack[key] ?? []).forEach((n) => {
      if (n.startTick < end - start) {
        t.notes.push({ ...n, id: uid(), startTick: start + n.startTick });
      }
    });
  });
  return true;
}

export function copyNotes(ids: Set<string>, targetState: AppState = state): number {
  const hits: Array<{ trackKey: string; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    const key = getTrackKey(t);
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ trackKey: key, note: { ...n } });
    });
  });
  if (!hits.length) return 0;
  const minTick = Math.min(...hits.map((h) => h.note.startTick));
  noteClipboard = hits.map((h) => ({ ...h, relTick: h.note.startTick - minTick }));
  return noteClipboard.length;
}

export function cutNotes(ids: Set<string>, targetState: AppState = state): number {
  const count = copyNotes(ids, targetState);
  if (count > 0) deleteNotesByIds(ids, targetState);
  return count;
}

export function pasteNotes(
  targetTick: number,
  fallbackTrackKey?: string,
  targetState: AppState = state
): string[] {
  if (!noteClipboard.length) return [];
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const createdIds: string[] = [];
  noteClipboard.forEach((item) => {
    const tKey = fallbackTrackKey ?? item.trackKey;
    const track =
      tKey === 'rhythm'
        ? targetState.tracks.rhythm
        : getAllPitchedTracks(targetState).find((tr) => getTrackKey(tr) === tKey) ?? getPitchedTrackById(item.trackKey, targetState);
    const startTick = Math.max(0, Math.min(totalTicks - 60, targetTick + item.relTick));
    const newId = uid();
    track.notes.push({ ...item.note, id: newId, startTick });
    createdIds.push(newId);
  });
  return createdIds;
}

export function duplicateNotes(ids: Set<string>, targetState: AppState = state): string[] {
  if (!ids.size) return [];
  const hits: Array<{ track: Track; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ track: t, note: n });
    });
  });
  if (!hits.length) return [];
  saveSnapshot(targetState);
  const minStart = Math.min(...hits.map((h) => h.note.startTick));
  const maxEnd = Math.max(...hits.map((h) => h.note.startTick + h.note.durationTicks));
  const offset = Math.max(STEP_TICKS, maxEnd - minStart);
  const totalTicks = getSongTotalTicks(targetState);
  const newIds: string[] = [];
  hits.forEach(({ track, note }) => {
    const startTick = Math.min(totalTicks - 60, note.startTick + offset);
    const id = uid();
    track.notes.push({ ...note, id, startTick });
    newIds.push(id);
  });
  return newIds;
}

// =========================================================================
// NOTE-LEVEL NOTATION MUTATORS (ACCIDENTALS, DURATION, DOTS, TUPLETS, TIES, ARTICULATIONS, LYRICS)
// =========================================================================

function forEachSelectedNote(
  ids: Set<string>,
  fn: (track: Track, note: NoteEvent) => boolean,
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  let changed = 0;
  let saved = false;
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (!ids.has(note.id)) return;
      if (!saved) {
        saveSnapshot(targetState);
        saved = true;
      }
      if (fn(track, note)) changed++;
    });
  });
  return changed;
}

export function setNoteAccidental(ids: Set<string>, acc: AccidentalType, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    const res = applyAccidentalToMidi(note.pitchMidi, acc, key);
    note.pitchMidi = res.pitchMidi;
    note.accidental = res.accidental;
    note.preferredSpelling = res.preferredSpelling;
    return true;
  }, targetState);
}

export function toggleEnharmonicSpelling(ids: Set<string>, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    const next = toggleEnharmonicOfNote(note, key);
    note.preferredSpelling = next.preferredSpelling;
    note.accidental = next.accidental;
    return true;
  }, targetState);
}

export function setNoteDuration(
  ids: Set<string>,
  baseTicks: number,
  dotted = false,
  triplet = false,
  targetState: AppState = state
): number {
  const totalTicks = getSongTotalTicks(targetState);
  const eff = getEffectiveEntryDuration(baseTicks, dotted, triplet);
  return forEachSelectedNote(ids, (_track, note) => {
    note.durationTicks = Math.max(30, Math.min(totalTicks - note.startTick, eff));
    note.tuplet = triplet ? { actual: 3, normal: 2 } : null;
    return true;
  }, targetState);
}

export function toggleNoteDot(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  return forEachSelectedNote(ids, (_track, note) => {
    // Detect if already dotted (ratio ~1.5x of standard power-of-2 value)
    const standards = [60, 120, 240, 480, 960, 1920];
    const dottedMatch = standards.find((b) => Math.abs(note.durationTicks - b * 1.5) <= 6);
    if (dottedMatch) {
      note.durationTicks = dottedMatch;
    } else {
      note.durationTicks = Math.min(totalTicks - note.startTick, Math.round(note.durationTicks * 1.5));
    }
    return true;
  }, targetState);
}

export function toggleNoteTriplet(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.tuplet) {
      note.durationTicks = Math.min(totalTicks - note.startTick, Math.round((note.durationTicks * note.tuplet.actual) / note.tuplet.normal));
      note.tuplet = null;
    } else {
      note.durationTicks = Math.max(20, Math.round((note.durationTicks * 2) / 3));
      note.tuplet = { actual: 3, normal: 2 };
    }
    return true;
  }, targetState);
}

export function toggleNoteTie(ids: Set<string>, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.isRest) return false;
    note.tied = !note.tied;
    return true;
  }, targetState);
}

export function toggleNoteSlur(ids: Set<string>, targetState: AppState = state): number {
  const ordered: Array<{ track: Track; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (ids.has(note.id) && !note.isRest) ordered.push({ track, note });
    });
  });
  if (!ordered.length) return 0;
  saveSnapshot(targetState);
  ordered.sort((a, b) => a.note.startTick - b.note.startTick);
  if (ordered.length === 1) {
    const n = ordered[0].note;
    if (n.slurStart) { n.slurStart = false; n.slurEnd = false; }
    else { n.slurStart = true; }
    return 1;
  }
  const first = ordered[0].note;
  const last = ordered[ordered.length - 1].note;
  const clearing = Boolean(first.slurStart && last.slurEnd);
  first.slurStart = !clearing;
  last.slurEnd = !clearing;
  return ordered.length;
}

export function toggleNoteArticulation(
  ids: Set<string>,
  art: ArticulationType,
  targetState: AppState = state
): number {
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.isRest) return false;
    const list = note.articulations ? [...note.articulations] : [];
    const idx = list.indexOf(art);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(art);
    note.articulations = list.length ? list : undefined;
    return true;
  }, targetState);
}

export function setNoteOrnament(
  ids: Set<string>,
  ornament: OrnamentType | null,
  targetState: AppState = state
): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    note.ornament = note.ornament === ornament ? null : ornament;
    return true;
  }, targetState);
}

export function setNoteLyric(noteId: string, lyric: string, targetState: AppState = state): boolean {
  for (const track of getAllTracks(targetState)) {
    const note = track.notes.find((n) => n.id === noteId);
    if (note) {
      saveSnapshot(targetState);
      note.lyric = lyric.trim() || undefined;
      return true;
    }
  }
  return false;
}

export function setNoteVoice(ids: Set<string>, voice: 1 | 2, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    note.voice = voice;
    return true;
  }, targetState);
}

export function harmonizeSelectedNotes(
  ids: Set<string>,
  scaleSteps: number,
  targetState: AppState = state
): string[] {
  const newIds: string[] = [];
  let saved = false;
  getAllPitchedTracks(targetState).forEach((track) => {
    const toAdd: NoteEvent[] = [];
    track.notes.forEach((n) => {
      if (!ids.has(n.id) || n.isRest) return;
      if (!saved) {
        saveSnapshot(targetState);
        saved = true;
      }
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const harmPitch = moveMidiByScaleSteps(n.pitchMidi, scaleSteps, key);
      if (harmPitch === n.pitchMidi) return;
      const id = uid();
      toAdd.push({
        id,
        pitchMidi: harmPitch,
        startTick: n.startTick,
        durationTicks: n.durationTicks,
        velocity: Math.max(0.25, +(n.velocity * 0.85).toFixed(2)),
        voice: scaleSteps < 0 ? 2 : 1,
      });
      newIds.push(id);
    });
    track.notes.push(...toAdd);
  });
  return newIds;
}

export function scaleSelectedRhythm(
  ids: Set<string>,
  factor: number,
  targetState: AppState = state
): number {
  const hits: NoteEvent[] = [];
  getAllTracks(targetState).forEach((t) => t.notes.forEach((n) => { if (ids.has(n.id)) hits.push(n); }));
  if (!hits.length) return 0;
  saveSnapshot(targetState);
  const anchor = Math.min(...hits.map((n) => n.startTick));
  const totalTicks = getSongTotalTicks(targetState);
  hits.forEach((n) => {
    const rel = n.startTick - anchor;
    n.startTick = Math.max(0, Math.min(totalTicks - 30, Math.round(anchor + rel * factor)));
    n.durationTicks = Math.max(30, Math.min(totalTicks - n.startTick, Math.round(n.durationTicks * factor)));
  });
  return hits.length;
}

export function applyChordProgression(
  progId: string,
  startBar = 0,
  targetState: AppState = state
): boolean {
  const prog = CHORD_PROGRESSIONS.find((p) => p.id === progId);
  if (!prog) return false;
  saveSnapshot(targetState);
  const rootShift = getShortestRootShift('C Major', targetState.keyMode);
  const total = getTotalBars(targetState);
  const span = Math.min(4, total - startBar);
  for (let i = 0; i < span; i++) {
    const b = startBar + i;
    const tpl = prog.chords[i % prog.chords.length];
    const mapped = mapChordBetweenKeys(
      { id: 'tmp', bar: b, root: tpl.root, quality: tpl.quality, voicing: tpl.voicing ?? 'close', inversion: tpl.inversion ?? 0, strum: 18 },
      'C Major',
      targetState.keyMode,
      rootShift
    );
    targetState.chords = targetState.chords.filter((c) => c.bar !== b);
    targetState.chords.push({
      id: uid(),
      bar: b,
      beatOffsetTicks: 0,
      root: mapped.root,
      quality: mapped.quality,
      voicing: tpl.voicing ?? 'close',
      inversion: tpl.inversion ?? 0,
      strum: 18,
    });
    syncBarFromChord(b, targetState);
  }
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
  return true;
}

export function applyEuclideanDrumRow(
  midi: number,
  hits: number,
  steps = 16,
  rotation = 0,
  barIdx = 0,
  targetState: AppState = state
): number {
  saveSnapshot(targetState);
  const pattern = generateEuclideanPattern(hits, steps, rotation);
  const targetBars =
    barIdx < 0
      ? Array.from({ length: getTotalBars(targetState) }, (_, i) => i)
      : [Math.max(0, Math.min(getTotalBars(targetState) - 1, barIdx))];

  targetBars.forEach((b) => {
    const s = getBarStartTick(b, targetState);
    const dur = getBarDurationTicks(b, targetState);
    const e = s + dur;
    const barSteps = Math.max(2, Math.round(dur / STEP_TICKS));
    targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
      (n) => !(n.pitchMidi === midi && n.startTick >= s && n.startTick < e)
    );
    pattern.forEach((stepIdx, i) => {
      const slot = Math.round((stepIdx / Math.max(1, steps)) * barSteps) % barSteps;
      const tick = s + slot * STEP_TICKS;
      const vel = i === 0 || slot % 4 === 0 ? 0.9 : 0.68;
      targetState.tracks.rhythm.notes.push({
        id: uid(),
        pitchMidi: midi,
        startTick: tick,
        durationTicks: STEP_TICKS,
        velocity: vel,
        isGhostNote: false,
      });
    });
  });
  return pattern.length;
}

// =========================================================================
// SERIALIZATION & UNDO/REDO (v3 WITH v1/v2 COMPATIBILITY)
// =========================================================================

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
    loopEnabled: targetState.loopEnabled,
    loopStartBar: targetState.loopStartBar,
    loopEndBar: targetState.loopEndBar,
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
    extraTracks: targetState.extraTracks.map((t) => ({
      ...t,
      notes: t.notes.map((n) => ({ ...n })),
      synth: clonePatch(t.synth),
      mixer: { ...getTrackMixer(t) },
      arp: { ...getTrackArp(t) },
    })),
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
  if (typeof data.sidechainDepth === 'number') {
    targetState.sidechainDepth = Math.max(0, Math.min(100, data.sidechainDepth));
  }
  if (data.activeBlueprint) targetState.activeBlueprint = data.activeBlueprint;
  if (data.drumKit) targetState.drumKit = data.drumKit;
  if (data.drumPads) targetState.drumPads = { ...data.drumPads };
  if (Array.isArray(data.automations)) {
    targetState.automations = data.automations.map((l) => ({
      ...l,
      points: (l.points ?? []).map((p) => ({ ...p })).sort((a, b) => a.tick - b.tick),
    }));
  } else {
    targetState.automations = [];
  }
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
  for (let b = 0; b < targetState.totalBars; b++) {
    if (!targetState.chords.some((c) => c.bar === b)) {
      targetState.chords.push({ id: uid(), bar: b, beatOffsetTicks: 0, root: 'C', quality: 'maj', voicing: 'close', inversion: 0, strum: 18 });
    }
  }
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));

  targetState.loopEnabled = Boolean(data.loopEnabled);
  targetState.loopStartBar = typeof data.loopStartBar === 'number' ? data.loopStartBar : 0;
  targetState.loopEndBar = typeof data.loopEndBar === 'number' ? data.loopEndBar : targetState.totalBars - 1;
  targetState.sections = Array.isArray(data.sections)
    ? data.sections.map((sec) => ({ ...sec, id: sec.id || uid() }))
    : [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }];

  targetState.tracks.melody.notes = data.tracks.melody.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.harmony.notes = data.tracks.harmony.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.bass.notes = data.tracks.bass.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.rhythm.notes = data.tracks.rhythm.map((n) => ({ ...n, id: n.id || uid() }));

  (['melody', 'harmony', 'bass'] as PitchedRole[]).forEach((role) => {
    const instId = data.instruments?.[role] ?? DEFAULT_INSTRUMENT_IDS[role];
    const inst = getInstrumentById(instId, role);
    targetState.tracks[role].instrumentId = inst.id;
    targetState.tracks[role].sub = inst.name;
    targetState.tracks[role].clef = data.clefs?.[role];
    targetState.tracks[role].mixer = { ...makeDefaultMixer(inst.patch.macros.space), ...(data.mixers?.[role] ?? {}) };
    targetState.tracks[role].arp = { ...makeDefaultArp(), ...(data.arps?.[role] ?? {}) };
  });
  targetState.tracks.rhythm.mixer = { ...makeDefaultMixer(10), ...(data.mixers?.rhythm ?? {}) };

  if (data.synths) {
    if (data.synths.melody) targetState.tracks.melody.synth = { ...makeSynthPatch('melody'), ...clonePatch(data.synths.melody) };
    if (data.synths.harmony) targetState.tracks.harmony.synth = { ...makeSynthPatch('harmony'), ...clonePatch(data.synths.harmony) };
    if (data.synths.bass) targetState.tracks.bass.synth = { ...makeSynthPatch('bass'), ...clonePatch(data.synths.bass) };
  }

  targetState.extraTracks = Array.isArray(data.extraTracks)
    ? data.extraTracks.slice(0, MAX_EXTRA_TRACKS).map((t, i) => {
        const inst = getInstrumentById(t.instrumentId, t.role ?? 'melody');
        return {
          ...t,
          id: t.id || `extra-${uid()}`,
          color: t.color || EXTRA_TRACK_COLORS[i % EXTRA_TRACK_COLORS.length],
          notes: (t.notes ?? []).map((n) => ({ ...n, id: n.id || uid() })),
          synth: { ...clonePatch(inst.patch), ...(t.synth ? clonePatch(t.synth) : {}) },
          mixer: { ...makeDefaultMixer(inst.patch.macros.space), ...(t.mixer ?? {}) },
          arp: { ...makeDefaultArp(), ...(t.arp ?? {}) },
        };
      })
    : [];

  clampIndicesAfterResize(targetState);
  if (targetState.soundLabLane !== 'melody' && targetState.soundLabLane !== 'harmony' && targetState.soundLabLane !== 'bass') {
    if (!targetState.extraTracks.some((t) => t.id === targetState.soundLabLane)) targetState.soundLabLane = 'melody';
  }
  if (targetState.activePrLane !== 'melody' && targetState.activePrLane !== 'harmony' && targetState.activePrLane !== 'bass') {
    if (!targetState.extraTracks.some((t) => t.id === targetState.activePrLane)) targetState.activePrLane = 'melody';
  }
}

export function saveSnapshot(targetState: AppState = state): void {
  targetState.history.push(serializeState(targetState));
  if (targetState.history.length > MAX_HISTORY) targetState.history.shift();
  targetState.future = [];
}

export function restoreSnapshot(snapshot: string, targetState: AppState = state): void {
  const parsed = JSON.parse(snapshot) as SerializedProject;
  applySerializedProject(parsed, targetState);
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

export function loadBlueprintIntoState(name: BlueprintName, pushHistory = true, targetState: AppState = state): void {
  if (pushHistory) saveSnapshot(targetState);
  const bp = buildBlueprint(name);
  targetState.activeBlueprint = name;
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
  targetState.loopEnabled = false;
  targetState.loopStartBar = 0;
  targetState.loopEndBar = bp.chords.length - 1;
  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
  targetState.sections = [{ id: uid(), name: 'Main', bar: 0, color: '#5A9BD4' }];
  targetState.chords = bp.chords.map((c) => ({ ...c, beatOffsetTicks: 0 }));
  targetState.tracks.melody.notes = bp.melody;
  targetState.tracks.rhythm.notes = bp.rhythm;
  targetState.extraTracks.forEach((t) => { t.notes = []; });
  for (let b = 0; b < bp.chords.length; b++) syncBarFromChord(b, targetState);
}

// =========================================================================
// KEY / TRANSPOSE / MOTIF / MIDI TRANSFORM MUTATORS
// =========================================================================

export function transposeProject(semitones: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.chords.forEach((c) => {
    c.root = transposeRootName(c.root, semitones);
    if (c.bassNote) c.bassNote = transposeRootName(c.bassNote, semitones);
  });
  getAllPitchedTracks(targetState).forEach((track) => {
    const inst = getInstrumentById(track.instrumentId, track.role);
    track.notes.forEach((n) => {
      if (n.isRest) return;
      n.pitchMidi = Math.max(Math.min(21, inst.range.minMidi), Math.min(Math.max(108, inst.range.maxMidi), n.pitchMidi + semitones));
      if (n.accidental && n.accidental !== 'auto') n.accidental = 'auto';
    });
  });
}

export function changeProjectKey(newKey: string, targetState: AppState = state): boolean {
  if (!SCALES[newKey] || newKey === targetState.keyMode) return false;
  saveSnapshot(targetState);

  const oldKey = targetState.keyMode;
  const rootShift = getShortestRootShift(oldKey, newKey);
  targetState.keyMode = newKey;

  targetState.chords.forEach((c) => {
    const mapped = mapChordBetweenKeys(c, oldKey, newKey, rootShift);
    c.root = mapped.root;
    c.quality = mapped.quality;
    if (c.bassNote) c.bassNote = transposeRootName(c.bassNote, rootShift);
  });

  const fallbackRanges: Record<PitchedRole, { min: number; max: number }> = {
    melody: { min: 57, max: 83 },
    harmony: { min: 45, max: 76 },
    bass: { min: 33, max: 57 },
  };

  getAllPitchedTracks(targetState).forEach((track) => {
    const pitched = track.notes.filter((n) => !n.isRest);
    if (!pitched.length) return;
    const inst = getInstrumentById(track.instrumentId, track.role);
    const minBound = Math.max(inst.range.minMidi, fallbackRanges[track.role].min);
    const maxBound = Math.min(inst.range.maxMidi, fallbackRanges[track.role].max);
    const range = minBound <= maxBound
      ? { min: minBound, max: maxBound }
      : { min: inst.range.minMidi, max: inst.range.maxMidi };
    const mapped = pitched.map((n) => mapMidiBetweenKeys(n.pitchMidi, oldKey, newKey, rootShift));
    const minP = Math.min(...mapped);
    const maxP = Math.max(...mapped);
    let octShift = 0;
    if (minP < range.min && maxP + 12 <= range.max) octShift = 12;
    else if (maxP > range.max && minP - 12 >= range.min) octShift = -12;

    pitched.forEach((n, idx) => {
      n.pitchMidi = Math.max(21, Math.min(108, mapped[idx] + octShift));
    });
  });

  return true;
}

export function quantizeTrackNotes(
  trackId: string,
  snapTicks = state.prSnapTicks,
  ids?: Set<string>,
  targetState: AppState = state
): number {
  const track = getPitchedTrackById(trackId, targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const targets = ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes;
  let changed = 0;
  let saved = false;
  targets.forEach((n) => {
    const nextStart = Math.max(0, Math.min(totalTicks - snapTicks, Math.round(n.startTick / snapTicks) * snapTicks));
    if (nextStart !== n.startTick) {
      if (!saved) { saveSnapshot(targetState); saved = true; }
      n.startTick = nextStart;
      changed++;
    }
  });
  return changed;
}

export function humanizeTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = ids && ids.size ? track.notes.filter((n) => ids.has(n.id) && !n.isRest) : track.notes.filter((n) => !n.isRest);
  if (!targets.length) return 0;
  saveSnapshot(targetState);
  targets.forEach((n, idx) => {
    const hash = Math.sin(idx * 19.37 + n.startTick * 0.013) * 43758.5453;
    const frac = hash - Math.floor(hash);
    const dv = (frac - 0.5) * 0.24;
    const onBeat = n.startTick % PPQ === 0 ? 0.06 : -0.02;
    n.velocity = +Math.max(0.28, Math.min(1, n.velocity + dv + onBeat)).toFixed(2);
  });
  return targets.length;
}

export function legatoTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const sorted = [...(ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes)].sort(
    (a, b) => a.startTick - b.startTick
  );
  if (!sorted.length) return 0;
  saveSnapshot(targetState);
  sorted.forEach((n, i) => {
    let nextStart = totalTicks;
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].startTick > n.startTick) { nextStart = sorted[j].startTick; break; }
    }
    n.durationTicks = Math.max(STEP_TICKS, Math.min(totalTicks - n.startTick, nextStart - n.startTick));
  });
  return sorted.length;
}

export function scaleSnapTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = ids && ids.size ? track.notes.filter((n) => ids.has(n.id) && !n.isRest) : track.notes.filter((n) => !n.isRest);
  let fixed = 0;
  let saved = false;
  targets.forEach((n) => {
    const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
    if (isPitchInKey(n.pitchMidi, key)) return;
    const scale = SCALES[key] ?? SCALES['C Major'];
    if (!saved) { saveSnapshot(targetState); saved = true; }
    for (let d = 1; d <= 2; d++) {
      if (scale.intervals.includes(((n.pitchMidi - d - scale.root) % 12 + 12) % 12)) { n.pitchMidi -= d; fixed++; return; }
      if (scale.intervals.includes(((n.pitchMidi + d - scale.root) % 12 + 12) % 12)) { n.pitchMidi += d; fixed++; return; }
    }
  });
  return fixed;
}

export function shiftTrackOctave(trackId: string, octaves: number, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = ids && ids.size ? track.notes.filter((n) => ids.has(n.id) && !n.isRest) : track.notes.filter((n) => !n.isRest);
  if (!targets.length) return 0;
  saveSnapshot(targetState);
  const delta = octaves * 12;
  targets.forEach((n) => { n.pitchMidi = Math.max(21, Math.min(108, n.pitchMidi + delta)); });
  return targets.length;
}

export function invertMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes.filter((n) => !n.isRest);
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const pivot = notes[0].pitchMidi;
  notes.forEach((n) => { n.pitchMidi = Math.max(55, Math.min(86, pivot - (n.pitchMidi - pivot))); });
  return true;
}

export function retrogradeMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (notes.length < 2) return false;
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  notes.forEach((n) => {
    const newStart = totalTicks - (n.startTick + n.durationTicks);
    n.startTick = Math.max(0, Math.min(totalTicks - 60, Math.round(newStart / 60) * 60));
  });
  notes.sort((a, b) => a.startTick - b.startTick);
  return true;
}

export function shiftMelodyRhythm(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  notes.forEach((n) => { n.startTick = (n.startTick + 240) % totalTicks; });
  return true;
}

export function embellishMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes.filter((n) => !n.isRest);
  if (!notes.length) return false;
  saveSnapshot(targetState);
  notes.forEach((n, i) => {
    if (i % 2 === 1) {
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const scale = SCALES[key] ?? SCALES['C Major'];
      let cand = Math.max(58, Math.min(84, n.pitchMidi + (Math.random() > 0.5 ? 2 : -2)));
      let guard = 0;
      while (!scale.intervals.includes((cand - scale.root + 12) % 12) && guard < 12) { cand++; guard++; }
      n.pitchMidi = cand;
    }
  });
  return true;
}

export function clearRhythmBar(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barIdx < 0) { targetState.tracks.rhythm.notes = []; return; }
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter((n) => n.startTick < start || n.startTick >= end);
}

export function moveSelectedNotes(
  ids: Set<string>,
  opts: { deltaTicks?: number; deltaScaleSteps?: number; deltaSemitones?: number },
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  const dTicks = opts.deltaTicks ?? 0;
  const dScale = opts.deltaScaleSteps ?? 0;
  const dSemi = opts.deltaSemitones ?? 0;
  if (!dTicks && !dScale && !dSemi) return 0;

  const totalTicks = getSongTotalTicks(targetState);
  let moved = 0;
  let saved = false;

  getAllTracks(targetState).forEach((track) => {
    const isRhythm = track.role === 'rhythm';
    const inst = isRhythm ? null : getInstrumentById(track.instrumentId, track.role);
    const minM = isRhythm ? 0 : Math.min(track.role === 'bass' ? 24 : track.role === 'harmony' ? 36 : 48, inst!.range.minMidi);
    const maxM = isRhythm ? 127 : Math.max(track.role === 'bass' ? 60 : 88, inst!.range.maxMidi);
    track.notes.forEach((n) => {
      if (!ids.has(n.id)) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      if (dTicks !== 0) {
        const maxStart = Math.max(0, totalTicks - 60);
        n.startTick = Math.max(0, Math.min(maxStart, n.startTick + dTicks));
      }
      if (!isRhythm && !n.isRest) {
        if (dSemi !== 0) {
          n.pitchMidi = Math.max(minM, Math.min(maxM, n.pitchMidi + dSemi));
          n.accidental = undefined;
        } else if (dScale !== 0) {
          const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
          const movedPitch = moveMidiByScaleSteps(n.pitchMidi, dScale, key);
          n.pitchMidi = Math.max(minM, Math.min(maxM, movedPitch));
        }
      }
      moved++;
    });
  });

  return moved;
}

export function deleteNotesByIds(ids: Set<string>, targetState: AppState = state): number {
  if (!ids.size) return 0;
  let removed = 0;
  let saved = false;
  getAllTracks(targetState).forEach((track) => {
    const before = track.notes.length;
    if (before === 0 || !track.notes.some((n) => ids.has(n.id))) return;
    if (!saved) { saveSnapshot(targetState); saved = true; }
    track.notes = track.notes.filter((n) => !ids.has(n.id));
    removed += before - track.notes.length;
  });
  return removed;
}

export function generateBar4Fill(barIdx?: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const targetBar =
    typeof barIdx === 'number' && barIdx >= 0
      ? Math.min(getTotalBars(targetState) - 1, barIdx)
      : getTotalBars(targetState) - 1;
  const sBar = getBarStartTick(targetBar, targetState);
  const dur = getBarDurationTicks(targetBar, targetState);
  const totalSteps = Math.max(4, Math.round(dur / STEP_TICKS));
  const fillStart = Math.max(0, totalSteps - 8);
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
    (n) => !(n.startTick >= sBar + fillStart * STEP_TICKS && n.startTick < sBar + dur && (n.pitchMidi === 38 || n.pitchMidi === 37 || n.pitchMidi === 50 || n.pitchMidi === 45))
  );
  const offsets = [
    { off: 0, midi: 38, vel: 0.48, ghost: true },
    { off: 2, midi: 50, vel: 0.68 },
    { off: 4, midi: 50, vel: 0.78 },
    { off: 5, midi: 45, vel: 0.84 },
    { off: 6, midi: 38, vel: 0.9 },
    { off: 7, midi: 39, vel: 0.95 },
  ];
  offsets.forEach((h) => {
    const step = fillStart + h.off;
    if (step < totalSteps) {
      targetState.tracks.rhythm.notes.push({
        id: uid(),
        pitchMidi: h.midi,
        startTick: sBar + step * STEP_TICKS,
        durationTicks: STEP_TICKS,
        velocity: h.vel,
        isGhostNote: Boolean(h.ghost),
      });
    }
  });
  targetState.activeBar = targetBar;
}

export function applyLinterFix(issue: LinterIssue, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (issue.type === 'mud') {
    const s = getBarStartTick(issue.bar, targetState);
    const e = s + getBarDurationTicks(issue.bar, targetState);
    targetState.tracks.harmony.notes.forEach((n) => {
      if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi < 48) n.pitchMidi += 12;
    });
  } else if (issue.type === 'clash') {
    const s = getBarStartTick(issue.bar, targetState);
    const e = s + getBarDurationTicks(issue.bar, targetState);
    const harmNotes = targetState.tracks.harmony.notes.filter((n) => !n.isRest && n.startTick >= s && n.startTick < e);
    if (harmNotes.every((n) => n.pitchMidi - 12 >= 45)) {
      harmNotes.forEach((n) => { n.pitchMidi -= 12; });
    } else {
      targetState.tracks.melody.notes.forEach((n) => {
        if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi + 12 <= 84) n.pitchMidi += 12;
      });
    }
  } else if (issue.type === 'flat') {
    targetState.tracks.rhythm.notes.forEach((n) => {
      const onBeat = n.startTick % PPQ === 0;
      n.velocity = onBeat ? 0.88 : +(0.42 + Math.random() * 0.28).toFixed(2);
      n.isGhostNote = n.velocity < 0.35;
    });
  } else if (issue.type === 'tension' && issue.noteId) {
    const note = targetState.tracks.melody.notes.find((n) => n.id === issue.noteId);
    if (note) {
      const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
      const scale = SCALES[key] ?? SCALES['C Major'];
      for (let i = 1; i <= 3; i++) {
        if (scale.intervals.includes(((note.pitchMidi - i - scale.root) % 12 + 12) % 12)) { note.pitchMidi -= i; break; }
        if (scale.intervals.includes(((note.pitchMidi + i - scale.root) % 12 + 12) % 12)) { note.pitchMidi += i; break; }
      }
    }
  } else if (issue.type === 'leap' && issue.noteId) {
    const sorted = [...targetState.tracks.melody.notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick);
    const idx = sorted.findIndex((n) => n.id === issue.noteId);
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const curr = sorted[idx];
      while (curr.pitchMidi - prev.pitchMidi > 12) curr.pitchMidi -= 12;
      while (prev.pitchMidi - curr.pitchMidi > 12) curr.pitchMidi += 12;
    }
  } else if (issue.type === 'parallel') {
    const s = getBarStartTick(issue.bar, targetState);
    const e = s + getBarDurationTicks(issue.bar, targetState);
    targetState.tracks.harmony.notes.forEach((n) => {
      if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi >= 60) n.pitchMidi -= 12;
    });
  } else if (issue.type === 'range' && (issue.trackId || issue.role)) {
    fitTrackNotesToRange(issue.trackId ?? issue.role!, false, targetState);
  }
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
    return true;
  } catch {
    return false;
  }
}

export type { TrackRole };
