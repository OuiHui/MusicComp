import { describe, expect, it } from 'vitest';
import {
  clearChangeLog,
  getChangeLog,
  getLastChangeEntry,
  recordObservedChange,
  resetChangeObserver,
} from '../src/core/changeLog.ts';
import {
  diffProjects,
  formatBarRanges,
} from '../src/core/projectDiff.ts';
import {
  addBars,
  addExtraTrack,
  createInitialState,
  deleteBarRange,
  loadBlueprintIntoState,
  removeCoreTrack,
  serializeState,
} from '../src/core/state.ts';
import type { SerializedProject } from '../src/core/types.ts';

function cloneProject(): SerializedProject {
  const s = createInitialState();
  loadBlueprintIntoState('bright', false, s);
  return JSON.parse(serializeState(s)) as SerializedProject;
}

describe('Project Diff Engine & Change Tracking', () => {
  it('returns empty diff for identical snapshots', () => {
    const p = cloneProject();
    const diff = diffProjects(p, JSON.parse(JSON.stringify(p)) as SerializedProject);
    expect(diff.isEmpty).toBe(true);
    expect(diff.totalChangeCount).toBe(0);
    expect(diff.headline).toBe('No changes');
  });

  it('summarizes initial snapshot cleanly when prev is null', () => {
    const p = cloneProject();
    const diff = diffProjects(null, p);
    expect(diff.isInitial).toBe(true);
    expect(diff.isEmpty).toBe(false);
    expect(diff.bars.to).toBe(4);
    expect(diff.counts.barsAdded).toBe(4);
    expect(diff.counts.notesAdded).toBeGreaterThan(0);
    expect(diff.headline).toContain('Initial version');
    expect(diff.suggestedNote).toContain('Initial save');
  });

  it('formats contiguous and non-contiguous bar ranges compactly', () => {
    expect(formatBarRanges([0])).toBe('Bar 1');
    expect(formatBarRanges([4, 5, 6, 7])).toBe('Bars 5–8');
    expect(formatBarRanges([1, 2, 5, 7, 8])).toBe('Bars 2–3, 6, 8–9');
    expect(formatBarRanges([])).toBe('');
  });

  it('detects added and removed bars accurately', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const before = JSON.parse(serializeState(s)) as SerializedProject;

    addBars(2, s);
    const afterAdd = JSON.parse(serializeState(s)) as SerializedProject;
    const addDiff = diffProjects(before, afterAdd);
    expect(addDiff.bars.from).toBe(4);
    expect(addDiff.bars.to).toBe(6);
    expect(addDiff.bars.delta).toBe(2);
    expect(addDiff.bars.addedBars).toEqual([4, 5]);
    expect(addDiff.headline).toContain('+2 bars (Bars 5–6)');

    deleteBarRange(4, 5, s);
    const afterDel = JSON.parse(serializeState(s)) as SerializedProject;
    const delDiff = diffProjects(afterAdd, afterDel);
    expect(delDiff.bars.delta).toBe(-2);
    expect(delDiff.bars.removedBars).toEqual([4, 5]);
    expect(delDiff.headline).toContain('−2 bars (Bars 5–6)');
  });

  it('detects exact note additions, removals, pitch/duration/velocity changes, and bar moves', () => {
    const before = cloneProject();
    const after = JSON.parse(JSON.stringify(before)) as SerializedProject;

    const firstNote = after.tracks.melody[0];
    const origPitch = firstNote.pitchMidi;
    firstNote.pitchMidi = origPitch + 2;
    firstNote.durationTicks = 240;
    firstNote.velocity = 0.45;
    firstNote.startTick = 1920; // moved to bar 2

    const removedNote = after.tracks.melody.pop()!;
    after.tracks.melody.push({
      id: 'new-note-xyz',
      pitchMidi: 72,
      startTick: 0,
      durationTicks: 480,
      velocity: 0.9,
    });

    // Drum hit addition
    after.tracks.rhythm.push({
      id: 'new-kick-1',
      pitchMidi: 36,
      startTick: 120,
      durationTicks: 120,
      velocity: 0.95,
    });

    const diff = diffProjects(before, after);
    const melody = diff.tracks.find((t) => t.trackKey === 'melody')!;
    expect(melody).toBeDefined();
    expect(melody.noteCounts.modified).toBeGreaterThanOrEqual(1);
    expect(melody.noteCounts.added).toBe(1);
    expect(melody.noteCounts.removed).toBe(1);

    const modItem = melody.noteChanges.find((n) => n.kind === 'modified')!;
    expect(modItem.fromBar).toBe(0);
    expect(modItem.bar).toBe(1);
    expect(modItem.details.some((d) => d.includes('Pitch'))).toBe(true);
    expect(modItem.details.some((d) => d.includes('Moved Bar 1 → Bar 2'))).toBe(true);
    expect(modItem.details.some((d) => d.includes('Len'))).toBe(true);

    const removedItem = melody.noteChanges.find((n) => n.kind === 'removed')!;
    expect(removedItem.beforeLabel).toBeDefined();
    expect(removedNote.id).not.toBe('new-note-xyz');

    const drums = diff.tracks.find((t) => t.trackKey === 'rhythm')!;
    expect(drums.noteChanges.some((n) => n.kind === 'added' && n.noteLabel === 'Kick')).toBe(true);
  });

  it('detects settings, chords, structure, synth/mixer, extra tracks, and removed core tracks', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const before = JSON.parse(serializeState(s)) as SerializedProject;

    s.bpm = 124;
    s.keyMode = 'A Minor';
    s.timeSignature = { numerator: 3, denominator: 4 };
    s.timeSigChanges = { 2: { numerator: 5, denominator: 4 } };
    s.chords[0].root = 'F';
    s.chords[0].quality = 'maj7';
    s.tracks.melody.synth.cutoff = 2400;
    s.tracks.melody.mixer!.reverbSend = 75;
    s.master.reverbReturn = 60;
    addExtraTrack('violin', 'STRINGS', s);
    removeCoreTrack('bass', s);

    const after = JSON.parse(serializeState(s)) as SerializedProject;
    const diff = diffProjects(before, after);

    expect(diff.settings.some((i) => i.label === 'Tempo' && i.after === '124 BPM')).toBe(true);
    expect(diff.settings.some((i) => i.label === 'Key' && i.after === 'A Minor')).toBe(true);
    expect(diff.settings.some((i) => i.label === 'Time Sig' && i.after === '3/4')).toBe(true);
    expect(diff.structure.some((i) => i.category === 'meter' && i.bar === 2)).toBe(true);
    expect(diff.chords.some((c) => c.bar === 0 && c.after?.includes('Fmaj7'))).toBe(true);
    expect(diff.tracks.some((t) => t.status === 'added' && t.trackName === 'STRINGS')).toBe(true);
    expect(diff.tracks.some((t) => t.status === 'removed' && t.trackKey === 'bass')).toBe(true);
    const mel = diff.tracks.find((t) => t.trackKey === 'melody')!;
    expect(mel.metaChanges.some((m) => m.label === 'Cutoff')).toBe(true);
    expect(mel.metaChanges.some((m) => m.label === 'Reverb Send')).toBe(true);
    expect(diff.masterChanges.some((m) => m.label === 'Reverb Return')).toBe(true);
  });

  it('tracks live session edits via changeLog observer and ignores no-ops', () => {
    clearChangeLog();
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const snap0 = serializeState(s);
    resetChangeObserver(snap0);

    // No-op snapshot shouldn't log anything
    expect(recordObservedChange(snap0)).toBeNull();
    expect(getChangeLog()).toHaveLength(0);

    s.bpm = 132;
    const entry1 = recordObservedChange(serializeState(s), 'Tempo edit');
    expect(entry1).not.toBeNull();
    expect(entry1?.label).toBe('Tempo edit');
    expect(entry1?.summary).toContain('BPM 108→132');

    addBars(1, s);
    const entry2 = recordObservedChange(serializeState(s));
    expect(entry2?.summary).toContain('+1 bar (Bar 5)');

    expect(getChangeLog()).toHaveLength(2);
    expect(getLastChangeEntry()?.id).toBe(entry2?.id);

    clearChangeLog();
    expect(getChangeLog()).toHaveLength(0);
  });
});
