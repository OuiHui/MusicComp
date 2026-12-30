import { describe, expect, it } from 'vitest';
import { validateTrackInput } from '../api/_lib/trackValidation.ts';
import {
  clearChangeLog,
  computePendingDiff,
  getChangeLog,
  recordObservedChange,
  resetChangeObserver,
} from '../src/core/changeLog.ts';
import {
  isCloudTrackDirty,
  patchCloudBaselineTitle,
  setActiveCloudTrack,
  syncCloudTrackDirty,
} from '../src/core/cloudTracks.ts';
import { makeDefaultArp, makeDefaultMaster, makeDefaultMixer } from '../src/core/grooves.ts';
import { diffProjects } from '../src/core/projectDiff.ts';
import {
  addBars,
  addExtraTrack,
  applySerializedProject,
  changeProjectKey,
  createInitialState,
  loadBlueprintIntoState,
  redo,
  repairAllPitchedBars,
  serializeState,
  setDrumPadConfig,
  setKeySignatureChange,
  setTimeSignature,
  transposeProject,
  undo,
} from '../src/core/state.ts';
import type { SerializedProject } from '../src/core/types.ts';

function freshProject(): { state: ReturnType<typeof createInitialState>; project: SerializedProject; snap: string } {
  const s = createInitialState();
  loadBlueprintIntoState('bright', false, s);
  const snap = serializeState(s);
  return { state: s, project: JSON.parse(snap) as SerializedProject, snap };
}

function deepReverseKeys<T>(val: T): T {
  if (Array.isArray(val)) return val.map(deepReverseKeys) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).reverse()) {
      out[k] = deepReverseKeys((val as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  return val;
}

describe('False-Positive Change Detection Audit', () => {
  it('1. serialize -> applySerializedProject -> serialize round-trip stays clean', () => {
    const { project, snap } = freshProject();
    const s2 = createInitialState();
    applySerializedProject(project, s2);
    const snap2 = serializeState(s2);

    const diff = diffProjects(project, JSON.parse(snap2) as SerializedProject);
    expect(diff.isEmpty, `Expected empty diff, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Song', tags: [], latestVersion: 1, updatedAt: '' }, snap);
    expect(syncCloudTrackDirty(snap2)).toBe(false);
  });

  it('2. repairAllPitchedBars after applySerializedProject does not cause false changes on reopen', () => {
    const { project } = freshProject();
    const s2 = createInitialState();
    applySerializedProject(project, s2);
    repairAllPitchedBars(s2, { fillGapsWithRests: true });
    const snapAfterRepair = serializeState(s2);

    const diff = diffProjects(project, JSON.parse(snapAfterRepair) as SerializedProject);
    expect(diff.isEmpty, `Expected empty diff after repairAllPitchedBars, got: ${diff.headline}`).toBe(true);
  });

  it('3. API validateTrackInput round-trip does not introduce false diffs or dirty state', () => {
    const { project, snap } = freshProject();
    const validated = validateTrackInput({
      title: project.metadata?.title ?? 'Bright Pop',
      tags: [],
      note: '',
      project,
    });
    const serverRoundTrip = JSON.parse(JSON.stringify(validated.project)) as SerializedProject;

    const diff = diffProjects(project, serverRoundTrip);
    expect(diff.isEmpty, `Expected empty diff after validateTrackInput, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, snap);
    expect(syncCloudTrackDirty(JSON.stringify(serverRoundTrip, null, 2))).toBe(false);
  });

  it('4. Reordered JSON object keys (e.g. MongoDB BSON round-trip) must NOT mark dirty', () => {
    const { project, snap } = freshProject();
    const reordered = deepReverseKeys(project);
    const reorderedSnap = JSON.stringify(reordered, null, 2);

    const diff = diffProjects(project, reordered);
    expect(diff.isEmpty).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, snap);
    expect(syncCloudTrackDirty(reorderedSnap)).toBe(false);
  });

  it('5. Default/empty optional fields (automations undefined vs [], drumPads undefined vs {}, etc.) produce NO diff', () => {
    const { project } = freshProject();
    const normalized = JSON.parse(JSON.stringify(project)) as SerializedProject;
    delete normalized.automations;
    delete normalized.drumPads;
    delete normalized.repeatStarts;
    delete normalized.dynamics;
    delete normalized.hairpins;
    delete normalized.textMarks;
    delete normalized.removedTracks;
    delete normalized.extraTracks;

    const withEmpties: SerializedProject = {
      ...JSON.parse(JSON.stringify(normalized)),
      automations: [],
      drumPads: {},
      repeatStarts: [],
      dynamics: [],
      hairpins: [],
      textMarks: [],
      removedTracks: [],
      extraTracks: [],
    };

    const diff = diffProjects(normalized, withEmpties);
    expect(diff.isEmpty, `Expected empty diff for empty optional arrays/objs, got: ${diff.headline} | other=${JSON.stringify(diff.otherChanges)}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(normalized, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(withEmpties, null, 2))).toBe(false);
  });

  it('6. Legacy omitted master / mixers / arps / clefs / drumKit / concertPitch / swing / sidechain vs explicit defaults', () => {
    const { project } = freshProject();
    const legacy = JSON.parse(JSON.stringify(project)) as SerializedProject;
    delete legacy.master;
    delete legacy.mixers;
    delete legacy.arps;
    delete legacy.clefs;
    delete legacy.drumKit;
    delete legacy.concertPitch;
    delete legacy.loopEnabled;
    delete legacy.loopStartBar;
    delete legacy.loopEndBar;
    delete legacy.timeSignature;
    delete legacy.timeSigChanges;
    delete legacy.keyChanges;
    delete legacy.tempoChanges;
    delete legacy.barlines;
    delete legacy.voltas;
    delete legacy.navMarkers;

    const withDefaults: SerializedProject = {
      ...JSON.parse(JSON.stringify(legacy)),
      master: makeDefaultMaster(),
      mixers: {
        melody: makeDefaultMixer(30),
        harmony: makeDefaultMixer(42),
        bass: makeDefaultMixer(8),
        rhythm: makeDefaultMixer(10),
      },
      arps: {
        melody: makeDefaultArp(),
        harmony: makeDefaultArp(),
        bass: makeDefaultArp(),
      },
      clefs: { melody: 'treble', harmony: 'treble', bass: 'bass' },
      drumKit: 'acoustic',
      concertPitch: true,
      loopEnabled: false,
      loopStartBar: 0,
      loopEndBar: (legacy.totalBars ?? 4) - 1,
      timeSignature: { numerator: 4, denominator: 4 },
      timeSigChanges: {},
      keyChanges: {},
      tempoChanges: {},
      barlines: {},
      voltas: {},
      navMarkers: {},
    };

    const diff = diffProjects(legacy, withDefaults);
    expect(
      diff.isEmpty,
      `Expected empty diff for omitted vs explicit defaults, got: ${diff.headline} | settings=${JSON.stringify(diff.settings)} | master=${JSON.stringify(diff.masterChanges)} | tracks=${JSON.stringify(diff.tracks.map((t) => ({ k: t.trackKey, m: t.metaChanges })))}`
    ).toBe(true);
  });

  it('7. Note optional defaults (isRest:false, tied:false, voice:1, accidental:"auto", ornament:null, tuplet:null, articulations:[], lyric:"") produce NO diff or dirty', () => {
    const { project } = freshProject();
    const withNoteDefaults = JSON.parse(JSON.stringify(project)) as SerializedProject;
    const n = withNoteDefaults.tracks.melody[0];
    n.isRest = false;
    n.tied = false;
    n.slurStart = false;
    n.slurEnd = false;
    n.isGhostNote = false;
    n.voice = 1;
    n.accidental = 'auto';
    n.ornament = null;
    n.tuplet = null;
    n.articulations = [];
    n.lyric = '';

    const diff = diffProjects(project, withNoteDefaults);
    expect(diff.isEmpty, `Expected empty diff for default note fields, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(project, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(withNoteDefaults, null, 2))).toBe(false);
  });

  it('8. Reordered note arrays (same notes in different order) produce NO diff or dirty', () => {
    const { project } = freshProject();
    const reordered = JSON.parse(JSON.stringify(project)) as SerializedProject;
    reordered.tracks.melody = [...reordered.tracks.melody].reverse();
    reordered.chords = [...reordered.chords].reverse();

    const diff = diffProjects(project, reordered);
    expect(diff.isEmpty, `Expected empty diff for reordered notes/chords, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(project, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(reordered, null, 2))).toBe(false);
  });

  it('9. Tiny floating-point noise in velocity / cutoff / lfoRate / pan produces NO diff or dirty', () => {
    const { project } = freshProject();
    const noisy = JSON.parse(JSON.stringify(project)) as SerializedProject;
    noisy.tracks.melody[0].velocity = (noisy.tracks.melody[0].velocity ?? 0.8) + 1e-12;
    if (noisy.synths?.melody) {
      noisy.synths.melody.cutoff = (noisy.synths.melody.cutoff ?? 5200) + 0.00001;
    }

    const diff = diffProjects(project, noisy);
    expect(diff.isEmpty, `Expected empty diff for float noise, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(project, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(noisy, null, 2))).toBe(false);
  });

  it('10. No-op state operations do NOT mark dirty or log changes', () => {
    const { state: s, snap } = freshProject();
    clearChangeLog();
    resetChangeObserver(snap);
    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, snap);

    addBars(0, s);
    transposeProject(0, s);
    changeProjectKey(s.keyMode, s);
    setTimeSignature({ ...s.timeSignature }, 0, s);
    setKeySignatureChange(0, s.keyMode, s);

    const afterSnap = serializeState(s);
    expect(recordObservedChange(afterSnap)).toBeNull();
    expect(getChangeLog()).toHaveLength(0);
    expect(syncCloudTrackDirty(afterSnap)).toBe(false);
    expect(isCloudTrackDirty()).toBe(false);
  });

  it('11. Re-initializing baseline after reload/no-baseline does not invent fake initial diff', () => {
    const { snap } = freshProject();
    // Simulate reload where active cloud track exists in localStorage, before baseline is loaded
    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 2, updatedAt: '' });
    // First syncCloudTrackDirty establishes baseline when suppressNextDirty is true
    expect(syncCloudTrackDirty(snap)).toBe(false);
    expect(computePendingDiff(snap, snap)?.isEmpty).toBe(true);
  });

  it('12. Default drumPad object vs omitted drumPad produces NO diff', () => {
    const { project } = freshProject();
    const withDefaultPad = JSON.parse(JSON.stringify(project)) as SerializedProject;
    withDefaultPad.drumPads = { 36: { pitch: 0, decay: 1.0, tone: 1.0, drive: 0, gain: 1.0 } };

    const diff = diffProjects(project, withDefaultPad);
    expect(diff.isEmpty, `Expected empty diff for default drum pad, got: ${diff.headline} | other=${JSON.stringify(diff.otherChanges)}`).toBe(true);
  });

  it('13. Synth patch undefined engine vs "analog" and undefined optional fields vs defaults', () => {
    const { project } = freshProject();
    const withDefaults = JSON.parse(JSON.stringify(project)) as SerializedProject;
    if (withDefaults.synths?.melody) {
      withDefaults.synths.melody.engine = 'analog';
      withDefaults.synths.melody.filterType = 'lowpass';
      withDefaults.synths.melody.filterSlope = 12;
      withDefaults.synths.melody.voiceMode = 'poly';
      withDefaults.synths.melody.glide = 0;
      withDefaults.synths.melody.subMix = 0;
      withDefaults.synths.melody.noiseAmount = 0;
      withDefaults.synths.melody.drive = 0;
      withDefaults.synths.melody.chorus = 0;
      withDefaults.synths.melody.delaySend = 0;
      withDefaults.synths.melody.unisonVoices = 1;
      withDefaults.synths.melody.o2Semitones = 0;
    }

    const diff = diffProjects(project, withDefaults);
    expect(
      diff.isEmpty,
      `Expected empty diff for default synth fields, got: ${diff.headline} | meta=${JSON.stringify(diff.tracks.map((t) => t.metaChanges))}`
    ).toBe(true);
  });

  it('14. Chord optional defaults (beatOffsetTicks:0, inversion:0, strum:18, voicing:"close", bassNote:"") produce NO diff', () => {
    const { project } = freshProject();
    const stripped = JSON.parse(JSON.stringify(project)) as SerializedProject;
    delete stripped.chords[0].beatOffsetTicks;
    delete (stripped.chords[0] as { inversion?: number }).inversion;
    delete (stripped.chords[0] as { strum?: number }).strum;
    delete stripped.chords[0].bassNote;

    const filled = JSON.parse(JSON.stringify(stripped)) as SerializedProject;
    filled.chords[0].beatOffsetTicks = 0;
    filled.chords[0].inversion = 0;
    filled.chords[0].strum = 18;
    filled.chords[0].bassNote = '';

    const diff = diffProjects(stripped, filled);
    expect(diff.isEmpty, `Expected empty diff for default chord fields, got: ${diff.headline} | chords=${JSON.stringify(diff.chords)}`).toBe(true);
  });

  it('15. Track-level ui/cosmetic fields (activeBar, selectedChordBar, scoreZoom, loop off range) do NOT trigger false changes', () => {
    const { project } = freshProject();
    const loopOffDifferentRange = JSON.parse(JSON.stringify(project)) as SerializedProject;
    loopOffDifferentRange.loopEnabled = false;
    loopOffDifferentRange.loopStartBar = 1;
    loopOffDifferentRange.loopEndBar = 2;

    const diff = diffProjects(project, loopOffDifferentRange);
    expect(diff.isEmpty, `Expected empty diff when loop is OFF and only hidden range changed, got: ${diff.headline}`).toBe(true);
  });

  it('16. activeBlueprint change alone or version field mismatch (2 vs 3) produces NO false diff', () => {
    const { project } = freshProject();
    const olderSchema = JSON.parse(JSON.stringify(project)) as SerializedProject;
    olderSchema.version = 2;
    olderSchema.activeBlueprint = 'melancholic';

    const diff = diffProjects(olderSchema, project);
    expect(diff.isEmpty, `Expected empty diff for schema version/blueprint metadata, got: ${diff.headline}`).toBe(true);

    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(olderSchema, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(project, null, 2))).toBe(false);
  });

  it('17. Same note velocity within 0.02 threshold does not trigger dirty flag mismatch vs diff', () => {
    const { project } = freshProject();
    const tinyVel = JSON.parse(JSON.stringify(project)) as SerializedProject;
    tinyVel.tracks.melody[0].velocity = (tinyVel.tracks.melody[0].velocity ?? 0.8) + 0.005;

    const diff = diffProjects(project, tinyVel);
    expect(diff.isEmpty).toBe(true);

    // Dirty flag should agree with diffProjects!
    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, JSON.stringify(project, null, 2));
    expect(syncCloudTrackDirty(JSON.stringify(tinyVel, null, 2))).toBe(false);
  });

  it('18. Empty string metadata fields vs undefined metadata produce NO diff', () => {
    const { project } = freshProject();
    const noMeta = JSON.parse(JSON.stringify(project)) as SerializedProject;
    delete noMeta.metadata;
    const blankMeta = JSON.parse(JSON.stringify(noMeta)) as SerializedProject;
    blankMeta.metadata = { title: '', subtitle: '', composer: '', copyright: '' };

    const diff = diffProjects(noMeta, blankMeta);
    expect(diff.isEmpty, `Expected empty diff for omitted vs blank metadata, got: ${diff.headline} | settings=${JSON.stringify(diff.settings)}`).toBe(true);
  });

  it('19. Renaming the active cloud track updates baseline title without faking unsaved changes', () => {
    const { state: s, snap } = freshProject();
    setActiveCloudTrack({ id: 't1', title: 'Old Title', tags: [], latestVersion: 2, updatedAt: '' }, snap);
    expect(syncCloudTrackDirty(snap)).toBe(false);

    s.metadata.title = 'New Title';
    patchCloudBaselineTitle('New Title');
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);
    expect(isCloudTrackDirty()).toBe(false);

    // Real edits after rename still properly mark dirty
    s.bpm = s.bpm + 4;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);
  });

  it('20. Undo after a real edit returns cleanly to saved state even though applySerializedProject sets automations:[]', () => {
    const { state: s, snap } = freshProject();
    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, snap);
    expect(s.automations).toBeUndefined();

    addBars(1, s);
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);

    expect(undo(s)).toBe(true);
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);
    expect(isCloudTrackDirty()).toBe(false);

    expect(redo(s)).toBe(true);
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);
  });

  it('21. No-op setTimeSignature, setKeySignatureChange, and transposeProject(0) do not push undo snapshots or regenerate note IDs', () => {
    const { state: s, snap } = freshProject();
    const origHarmonyIds = s.tracks.harmony.notes.map((n) => n.id);
    const origHistoryLen = s.history.length;

    setTimeSignature({ ...s.timeSignature }, 0, s);
    setTimeSignature({ ...s.timeSignature }, 2, s);
    setKeySignatureChange(2, s.keyMode, s);
    transposeProject(0, s);

    expect(s.history.length).toBe(origHistoryLen);
    expect(s.tracks.harmony.notes.map((n) => n.id)).toEqual(origHarmonyIds);
    expect(serializeState(s)).toBe(snap);
  });

  it('22. Tweaking a drum pad or synth param and returning it to default stays clean', () => {
    const { state: s, snap } = freshProject();
    setActiveCloudTrack({ id: 't1', title: 'Bright Pop', tags: [], latestVersion: 1, updatedAt: '' }, snap);

    setDrumPadConfig(36, { pitch: 4 }, s);
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);

    setDrumPadConfig(36, { pitch: 0 }, s);
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);

    const origCutoff = s.tracks.melody.synth.cutoff;
    s.tracks.melody.synth.cutoff = 1200;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(true);

    s.tracks.melody.synth.cutoff = origCutoff;
    expect(syncCloudTrackDirty(serializeState(s))).toBe(false);
  });

  it('23. Note with omitted velocity vs explicit 0.8 produces NO diff', () => {
    const { project } = freshProject();
    const withOmitted = JSON.parse(JSON.stringify(project)) as SerializedProject;
    const withExplicit = JSON.parse(JSON.stringify(project)) as SerializedProject;
    delete (withOmitted.tracks.melody[0] as { velocity?: number }).velocity;
    withExplicit.tracks.melody[0].velocity = 0.8;

    const diff = diffProjects(withOmitted, withExplicit);
    expect(diff.isEmpty, `Expected empty diff for omitted vs 0.8 velocity, got: ${diff.headline}`).toBe(true);
  });

  it('24. Extra track with omitted mixer/arp/clef matches explicit defaults', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addExtraTrack('violin', 'STRINGS', s);
    const full = JSON.parse(serializeState(s)) as SerializedProject;
    const stripped = JSON.parse(JSON.stringify(full)) as SerializedProject;
    delete stripped.extraTracks![0].mixer;
    delete stripped.extraTracks![0].arp;
    delete stripped.extraTracks![0].clef;

    const diff = diffProjects(stripped, full);
    expect(
      diff.isEmpty,
      `Expected empty diff for extra track defaults, got: ${diff.headline} | meta=${JSON.stringify(diff.tracks.map((t) => ({ k: t.trackKey, m: t.metaChanges })))}`
    ).toBe(true);
  });
});
