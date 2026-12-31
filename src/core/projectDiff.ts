import { DRUM_KITS } from './constants';
import { getInstrumentById } from './instruments';
import { formatTimeSig, getBarDurationTicks, normalizeTimeSig, timeSigEquals } from './meter';
import {
  DRUM_NAME_BY_MIDI,
  diffArps,
  diffMaster,
  diffMixers,
  diffNotesForTrack,
  diffScalar,
  diffSynthPatches,
  formatBarRanges,
  formatBeatOffset,
  formatChord,
  formatDurationShort,
  formatNotePitchOrDrum,
  formatPos,
  getMeterCtx,
  getProjectNoteCount,
  isSameDrumPad,
  parseProjectSnapshot,
} from './projectDiffFields';
import type {
  ChordDiffItem,
  FieldDiffItem,
  ProjectDiff,
  StructureDiffItem,
  TrackDiff,
} from './projectDiffTypes';
import type { ChordEvent, CoreRemovableTrackKey, PitchedTrack, SerializedProject } from './types';

export * from './projectDiffTypes';
export {
  formatBarRanges,
  formatDurationShort,
  formatNotePitchOrDrum,
  getProjectNoteCount,
  parseProjectSnapshot,
};

const REMOVABLE_CORE_KEYS: CoreRemovableTrackKey[] = ['harmony', 'bass', 'rhythm'];

function diffStructure(prev: SerializedProject, next: SerializedProject): StructureDiffItem[] {
  const out: StructureDiffItem[] = [];

  const tsKeys = new Set([...Object.keys(prev.timeSigChanges ?? {}), ...Object.keys(next.timeSigChanges ?? {})]);
  for (const k of tsKeys) {
    const bar = Number(k);
    const b = prev.timeSigChanges?.[bar];
    const a = next.timeSigChanges?.[bar];
    if (!b && a) {
      out.push({ kind: 'added', category: 'meter', bar, after: formatTimeSig(a), summary: `Bar ${bar + 1}: Time sig change → ${formatTimeSig(a)}` });
    } else if (b && !a) {
      out.push({ kind: 'removed', category: 'meter', bar, before: formatTimeSig(b), summary: `Bar ${bar + 1}: Removed time sig change (${formatTimeSig(b)})` });
    } else if (b && a && !timeSigEquals(b, a)) {
      out.push({ kind: 'modified', category: 'meter', bar, before: formatTimeSig(b), after: formatTimeSig(a), summary: `Bar ${bar + 1}: Time sig ${formatTimeSig(b)} → ${formatTimeSig(a)}` });
    }
  }

  const kcKeys = new Set([...Object.keys(prev.keyChanges ?? {}), ...Object.keys(next.keyChanges ?? {})]);
  for (const k of kcKeys) {
    const bar = Number(k);
    const b = prev.keyChanges?.[bar];
    const a = next.keyChanges?.[bar];
    if (!b && a) {
      out.push({ kind: 'added', category: 'key', bar, after: a, summary: `Bar ${bar + 1}: Key change → ${a}` });
    } else if (b && !a) {
      out.push({ kind: 'removed', category: 'key', bar, before: b, summary: `Bar ${bar + 1}: Removed key change (${b})` });
    } else if (b && a && b !== a) {
      out.push({ kind: 'modified', category: 'key', bar, before: b, after: a, summary: `Bar ${bar + 1}: Key change ${b} → ${a}` });
    }
  }

  const tcKeys = new Set([...Object.keys(prev.tempoChanges ?? {}), ...Object.keys(next.tempoChanges ?? {})]);
  for (const k of tcKeys) {
    const bar = Number(k);
    const b = prev.tempoChanges?.[bar];
    const a = next.tempoChanges?.[bar];
    const fmtT = (t?: { bpm: number; label?: string; ramp?: string }) =>
      t ? `${t.bpm} BPM${t.label ? ` (${t.label})` : ''}${t.ramp ? ` ${t.ramp}.` : ''}` : '';
    if (!b && a) out.push({ kind: 'added', category: 'tempo', bar, after: fmtT(a), summary: `Bar ${bar + 1}: Tempo → ${fmtT(a)}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'tempo', bar, before: fmtT(b), summary: `Bar ${bar + 1}: Removed tempo mark (${fmtT(b)})` });
    else if (b && a && fmtT(b) !== fmtT(a)) out.push({ kind: 'modified', category: 'tempo', bar, before: fmtT(b), after: fmtT(a), summary: `Bar ${bar + 1}: Tempo ${fmtT(b)} → ${fmtT(a)}` });
  }

  const bSec = new Map((prev.sections ?? []).map((s) => [s.bar, s]));
  const aSec = new Map((next.sections ?? []).map((s) => [s.bar, s]));
  for (const bar of new Set([...bSec.keys(), ...aSec.keys()])) {
    const b = bSec.get(bar);
    const a = aSec.get(bar);
    if (!b && a) out.push({ kind: 'added', category: 'section', bar, after: a.name, summary: `Bar ${bar + 1}: Added section "${a.name}"` });
    else if (b && !a) out.push({ kind: 'removed', category: 'section', bar, before: b.name, summary: `Bar ${bar + 1}: Removed section "${b.name}"` });
    else if (b && a && b.name !== a.name) out.push({ kind: 'modified', category: 'section', bar, before: b.name, after: a.name, summary: `Bar ${bar + 1}: Section "${b.name}" → "${a.name}"` });
  }

  const blKeys = new Set([...Object.keys(prev.barlines ?? {}), ...Object.keys(next.barlines ?? {})]);
  for (const k of blKeys) {
    const bar = Number(k);
    const b = prev.barlines?.[bar];
    const a = next.barlines?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'barline', bar, after: a, summary: `Bar ${bar + 1}: Barline → ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'barline', bar, before: b, summary: `Bar ${bar + 1}: Removed ${b} barline` });
    else out.push({ kind: 'modified', category: 'barline', bar, before: b, after: a, summary: `Bar ${bar + 1}: Barline ${b} → ${a}` });
  }

  const bRep = new Set(prev.repeatStarts ?? []);
  const aRep = new Set(next.repeatStarts ?? []);
  for (const bar of aRep) if (!bRep.has(bar)) out.push({ kind: 'added', category: 'repeat', bar, summary: `Bar ${bar + 1}: Added repeat start` });
  for (const bar of bRep) if (!aRep.has(bar)) out.push({ kind: 'removed', category: 'repeat', bar, summary: `Bar ${bar + 1}: Removed repeat start` });

  const vKeys = new Set([...Object.keys(prev.voltas ?? {}), ...Object.keys(next.voltas ?? {})]);
  for (const k of vKeys) {
    const bar = Number(k);
    const b = prev.voltas?.[bar];
    const a = next.voltas?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'volta', bar, summary: `Bar ${bar + 1}: Added ending ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'volta', bar, summary: `Bar ${bar + 1}: Removed ending ${b}` });
    else out.push({ kind: 'modified', category: 'volta', bar, summary: `Bar ${bar + 1}: Ending ${b} → ${a}` });
  }

  const navKeys = new Set([...Object.keys(prev.navMarkers ?? {}), ...Object.keys(next.navMarkers ?? {})]);
  for (const k of navKeys) {
    const bar = Number(k);
    const b = prev.navMarkers?.[bar];
    const a = next.navMarkers?.[bar];
    if (b === a) continue;
    if (!b && a) out.push({ kind: 'added', category: 'nav', bar, summary: `Bar ${bar + 1}: Added ${a}` });
    else if (b && !a) out.push({ kind: 'removed', category: 'nav', bar, summary: `Bar ${bar + 1}: Removed ${b}` });
    else out.push({ kind: 'modified', category: 'nav', bar, summary: `Bar ${bar + 1}: ${b} → ${a}` });
  }

  const diffSimpleSet = <T>(
    prevArr: T[] | undefined,
    nextArr: T[] | undefined,
    keyFn: (x: T) => string,
    barFn: (x: T) => number,
    fmt: (x: T) => string,
    category: StructureDiffItem['category']
  ) => {
    const bm = new Map((prevArr ?? []).map((x) => [keyFn(x), x]));
    const am = new Map((nextArr ?? []).map((x) => [keyFn(x), x]));
    for (const [k, v] of am) {
      if (!bm.has(k)) out.push({ kind: 'added', category, bar: barFn(v), after: fmt(v), summary: `Bar ${barFn(v) + 1}: Added ${fmt(v)}` });
    }
    for (const [k, v] of bm) {
      if (!am.has(k)) out.push({ kind: 'removed', category, bar: barFn(v), before: fmt(v), summary: `Bar ${barFn(v) + 1}: Removed ${fmt(v)}` });
    }
  };

  diffSimpleSet(
    prev.textMarks,
    next.textMarks,
    (t) => `${t.bar}:${t.beat}:${t.kind}:${t.text}`,
    (t) => t.bar,
    (t) => `${t.kind} "${t.text}"`,
    'text'
  );
  diffSimpleSet(
    prev.dynamics,
    next.dynamics,
    (d) => `${d.bar}:${d.beat}:${d.trackKey}:${d.level}`,
    (d) => d.bar,
    (d) => `dynamic ${d.level}${d.trackKey !== 'all' ? ` (${d.trackKey})` : ''}`,
    'dynamic'
  );
  diffSimpleSet(
    prev.hairpins,
    next.hairpins,
    (h) => `${h.startBar}:${h.startBeat}-${h.endBar}:${h.endBeat}:${h.trackKey}:${h.type}`,
    (h) => h.startBar,
    (h) => `${h.type} (bars ${h.startBar + 1}–${h.endBar + 1})`,
    'hairpin'
  );

  out.sort((a, b) => a.bar - b.bar || a.category.localeCompare(b.category));
  return out;
}

function diffChords(prev: SerializedProject, next: SerializedProject): ChordDiffItem[] {
  const out: ChordDiffItem[] = [];
  const slotKey = (c: ChordEvent) => `${c.bar}:${c.beatOffsetTicks ?? 0}`;
  const bMap = new Map<string, ChordEvent>();
  const aMap = new Map<string, ChordEvent>();
  for (const c of prev.chords ?? []) bMap.set(slotKey(c), c);
  for (const c of next.chords ?? []) aMap.set(slotKey(c), c);

  for (const k of new Set([...bMap.keys(), ...aMap.keys()])) {
    const b = bMap.get(k);
    const a = aMap.get(k);
    const ref = a ?? b!;
    const beatLbl = (ref.beatOffsetTicks ?? 0) > 0 ? ` ${formatBeatOffset(ref.beatOffsetTicks ?? 0)}` : '';
    if (!b && a) {
      const f = formatChord(a);
      out.push({ kind: 'added', bar: a.bar, beatLabel: beatLbl, after: f, summary: `Bar ${a.bar + 1}${beatLbl}: + ${f}` });
    } else if (b && !a) {
      const f = formatChord(b);
      out.push({ kind: 'removed', bar: b.bar, beatLabel: beatLbl, before: f, summary: `Bar ${b.bar + 1}${beatLbl}: − ${f}` });
    } else if (b && a) {
      const bf = formatChord(b);
      const af = formatChord(a);
      if (bf !== af || (b.strum ?? 18) !== (a.strum ?? 18)) {
        out.push({
          kind: 'modified',
          bar: a.bar,
          beatLabel: beatLbl,
          before: bf,
          after: af,
          summary: bf !== af
            ? `Bar ${a.bar + 1}${beatLbl}: ${bf} → ${af}`
            : `Bar ${a.bar + 1}${beatLbl}: ${af} strum ${b.strum ?? 18} → ${a.strum ?? 18}ms`,
        });
      }
    }
  }
  out.sort((a, b) => a.bar - b.bar || a.beatLabel.localeCompare(b.beatLabel));
  return out;
}

export function diffProjects(prev: SerializedProject | null | undefined, next: SerializedProject): ProjectDiff {
  const nextCtx = getMeterCtx(next);
  const nextBars = nextCtx.totalBars;

  const getCoreTrackLabel = (p: SerializedProject, role: 'melody' | 'harmony' | 'bass' | 'rhythm'): string => {
    const custom = (p.trackNames?.[role] ?? '').trim();
    if (custom) return custom;
    if (role === 'rhythm') return DRUM_KITS.find((k) => k.id === p.drumKit)?.label ?? 'Drum Kit';
    return getInstrumentById(p.instruments?.[role], role).name;
  };
  const getExtraTrackLabel = (et: PitchedTrack): string => {
    const custom = (et.name ?? '').trim();
    if (custom) return custom;
    return getInstrumentById(et.instrumentId, et.role ?? 'melody').name;
  };

  if (!prev) {
    const noteCount = getProjectNoteCount(next);
    const addedBars = Array.from({ length: nextBars }, (_, i) => i);
    const removedSet = new Set<string>(next.removedTracks ?? []);
    const activeTracks: TrackDiff[] = [];

    (['melody', 'harmony', 'bass', 'rhythm'] as const).forEach((role) => {
      if (removedSet.has(role)) return;
      const notes = (next.tracks[role] ?? []).filter((n) => !n.isRest);
      const tLabel = getCoreTrackLabel(next, role);
      activeTracks.push({
        trackKey: role,
        trackName: tLabel,
        role,
        status: 'added',
        metaChanges: role === 'rhythm' ? [] : [{ label: 'Instrument', after: next.instruments?.[role] ?? role, kind: 'added' }],
        noteCounts: { added: notes.length, removed: 0, modified: 0 },
        noteChanges: notes.map((n) => {
          const pos = formatPos(n.startTick, nextCtx);
          const lbl = formatNotePitchOrDrum(n, role, next.keyMode);
          const dur = formatDurationShort(n.durationTicks);
          return {
            kind: 'added',
            trackKey: role,
            trackName: tLabel,
            bar: pos.bar,
            posLabel: pos.posLabel,
            noteLabel: lbl,
            afterLabel: `${lbl} (${dur})`,
            details: [`${lbl} · ${dur}`],
            sortTick: n.startTick,
          };
        }),
      });
    });

    for (const et of next.extraTracks ?? []) {
      const notes = (et.notes ?? []).filter((n) => !n.isRest);
      const tLabel = getExtraTrackLabel(et);
      const tKey = et.id ?? tLabel;
      activeTracks.push({
        trackKey: tKey,
        trackName: tLabel,
        role: et.role,
        status: 'added',
        metaChanges: [{ label: 'Instrument', after: et.sub || et.instrumentId, kind: 'added' }],
        noteCounts: { added: notes.length, removed: 0, modified: 0 },
        noteChanges: notes.map((n) => {
          const pos = formatPos(n.startTick, nextCtx);
          const lbl = formatNotePitchOrDrum(n, et.role, next.keyMode);
          const dur = formatDurationShort(n.durationTicks);
          return {
            kind: 'added',
            trackKey: tKey,
            trackName: tLabel,
            bar: pos.bar,
            posLabel: pos.posLabel,
            noteLabel: lbl,
            afterLabel: `${lbl} (${dur})`,
            details: [`${lbl} · ${dur}`],
            sortTick: n.startTick,
          };
        }),
      });
    }

    const headline = `Initial version · ${nextBars} bar${nextBars === 1 ? '' : 's'} · ${noteCount} note${noteCount === 1 ? '' : 's'} · ${next.keyMode} · ${next.bpm} BPM`;
    return {
      isInitial: true,
      isEmpty: false,
      totalChangeCount: nextBars + noteCount,
      headline,
      suggestedNote: `Initial save (${nextBars} bars, ${next.keyMode}, ${next.bpm} BPM)`,
      bars: { from: 0, to: nextBars, delta: nextBars, addedBars, removedBars: [] },
      settings: [
        { label: 'Tempo', after: `${next.bpm} BPM`, kind: 'added' },
        { label: 'Key', after: next.keyMode, kind: 'added' },
        { label: 'Time Sig', after: formatTimeSig(normalizeTimeSig(next.timeSignature)), kind: 'added' },
      ],
      structure: [],
      chords: (next.chords ?? []).map((c) => ({
        kind: 'added',
        bar: c.bar,
        beatLabel: (c.beatOffsetTicks ?? 0) > 0 ? ` ${formatBeatOffset(c.beatOffsetTicks ?? 0)}` : '',
        after: formatChord(c),
        summary: `Bar ${c.bar + 1}: + ${formatChord(c)}`,
      })),
      tracks: activeTracks,
      masterChanges: [],
      otherChanges: [],
      counts: {
        barsAdded: nextBars,
        barsRemoved: 0,
        notesAdded: noteCount,
        notesRemoved: 0,
        notesModified: 0,
        chordsChanged: (next.chords ?? []).length,
        settingsChanged: 3,
        structureChanged: 0,
        tracksAdded: activeTracks.length,
        tracksRemoved: 0,
        tracksModified: 0,
        fxChanged: 0,
      },
    };
  }

  const prevCtx = getMeterCtx(prev);
  const prevBars = prevCtx.totalBars;
  const barDelta = nextBars - prevBars;
  const addedBars = barDelta > 0 ? Array.from({ length: barDelta }, (_, i) => prevBars + i) : [];
  const removedBars = barDelta < 0 ? Array.from({ length: -barDelta }, (_, i) => nextBars + i) : [];

  const settings: FieldDiffItem[] = [];
  diffScalar(settings, 'Title', prev.metadata?.title ?? '', next.metadata?.title ?? '');
  diffScalar(settings, 'Subtitle', prev.metadata?.subtitle ?? '', next.metadata?.subtitle ?? '');
  diffScalar(settings, 'Composer', prev.metadata?.composer ?? '', next.metadata?.composer ?? '');
  diffScalar(settings, 'Copyright', prev.metadata?.copyright ?? '', next.metadata?.copyright ?? '');
  diffScalar(settings, 'Tempo', prev.bpm, next.bpm, (v) => `${v} BPM`);
  diffScalar(settings, 'Key', prev.keyMode, next.keyMode);
  const pTs = normalizeTimeSig(prev.timeSignature);
  const nTs = normalizeTimeSig(next.timeSignature);
  if (!timeSigEquals(pTs, nTs)) {
    settings.push({ label: 'Time Sig', before: formatTimeSig(pTs), after: formatTimeSig(nTs), kind: 'modified' });
  }
  diffScalar(settings, 'Swing', prev.swing ?? 0, next.swing ?? 0, (v) => `${v}%`);
  diffScalar(settings, 'Sidechain', prev.sidechainDepth ?? 0, next.sidechainDepth ?? 0, (v) => `${v}%`);
  diffScalar(settings, 'Drum Kit', prev.drumKit ?? 'acoustic', next.drumKit ?? 'acoustic');
  diffScalar(settings, 'Concert Pitch', prev.concertPitch ?? true, next.concertPitch ?? true, (v) => (v ? 'Concert' : 'Transposing'));

  const structure = diffStructure(prev, next);
  const chords = diffChords(prev, next);

  const tracks: TrackDiff[] = [];
  const prevRemoved = new Set<string>(prev.removedTracks ?? []);
  const nextRemoved = new Set<string>(next.removedTracks ?? []);

  let notesAdded = 0;
  let notesRemoved = 0;
  let notesModified = 0;
  let tracksAdded = 0;
  let tracksRemoved = 0;
  let tracksModified = 0;
  let fxChanged = 0;

  for (const role of ['melody', 'harmony', 'bass', 'rhythm'] as const) {
    const isRemPrev = REMOVABLE_CORE_KEYS.includes(role as CoreRemovableTrackKey) && prevRemoved.has(role);
    const isRemNext = REMOVABLE_CORE_KEYS.includes(role as CoreRemovableTrackKey) && nextRemoved.has(role);
    const name = getCoreTrackLabel(isRemNext ? prev : next, role);

    if (isRemPrev && isRemNext) continue;

    if (isRemPrev && !isRemNext) {
      const addedNotes = next.tracks[role] ?? [];
      const nd = diffNotesForTrack(role, name, role, [], addedNotes, prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksAdded++;
      notesAdded += nd.counts.added;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'added',
        metaChanges: [{ label: 'Track', after: 'Restored', kind: 'added' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
      continue;
    }

    if (!isRemPrev && isRemNext) {
      const removedNotes = prev.tracks[role] ?? [];
      const nd = diffNotesForTrack(role, name, role, removedNotes, [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksRemoved++;
      notesRemoved += nd.counts.removed;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'removed',
        metaChanges: [{ label: 'Track', before: 'Active', after: 'Removed', kind: 'removed' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
      continue;
    }

    const metaChanges: FieldDiffItem[] = [];
    diffScalar(metaChanges, 'Name', (prev.trackNames?.[role] ?? '').trim(), (next.trackNames?.[role] ?? '').trim());
    if (role !== 'rhythm') {
      diffScalar(metaChanges, 'Instrument', prev.instruments?.[role] ?? '', next.instruments?.[role] ?? '');
      const defaultClef = getInstrumentById(prev.instruments?.[role], role).clef ?? (role === 'bass' ? 'bass' : 'treble');
      const nextDefaultClef = getInstrumentById(next.instruments?.[role], role).clef ?? (role === 'bass' ? 'bass' : 'treble');
      diffScalar(metaChanges, 'Clef', prev.clefs?.[role] ?? defaultClef, next.clefs?.[role] ?? nextDefaultClef);
      const synthDiffs = diffSynthPatches(prev.synths?.[role], next.synths?.[role]);
      fxChanged += synthDiffs.length;
      metaChanges.push(...synthDiffs);
      const arpDiffs = diffArps(prev.arps?.[role], next.arps?.[role]);
      fxChanged += arpDiffs.length;
      metaChanges.push(...arpDiffs);
    }
    const defaultRevSend = role === 'rhythm' ? 10 : role === 'bass' ? 8 : role === 'harmony' ? 42 : 30;
    const mixerDiffs = diffMixers(prev.mixers?.[role], next.mixers?.[role], defaultRevSend);
    fxChanged += mixerDiffs.length;
    metaChanges.push(...mixerDiffs);

    const nd = diffNotesForTrack(
      role,
      name,
      role,
      prev.tracks[role] ?? [],
      next.tracks[role] ?? [],
      prev.keyMode,
      next.keyMode,
      prevCtx,
      nextCtx
    );
    notesAdded += nd.counts.added;
    notesRemoved += nd.counts.removed;
    notesModified += nd.counts.modified;

    if (metaChanges.length > 0 || nd.items.length > 0) {
      tracksModified++;
      tracks.push({
        trackKey: role,
        trackName: name,
        role,
        status: 'modified',
        metaChanges,
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    }
  }

  const prevExtras = new Map<string, PitchedTrack>((prev.extraTracks ?? []).map((t, i) => [t.id ?? `${t.instrumentId}-${i}`, t]));
  const nextExtras = new Map<string, PitchedTrack>((next.extraTracks ?? []).map((t, i) => [t.id ?? `${t.instrumentId}-${i}`, t]));

  for (const id of new Set([...prevExtras.keys(), ...nextExtras.keys()])) {
    const bt = prevExtras.get(id);
    const at = nextExtras.get(id);
    if (!bt && at) {
      const aLabel = getExtraTrackLabel(at);
      const nd = diffNotesForTrack(id, aLabel, at.role, [], at.notes ?? [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksAdded++;
      notesAdded += nd.counts.added;
      tracks.push({
        trackKey: id,
        trackName: aLabel,
        role: at.role,
        status: 'added',
        metaChanges: [{ label: 'Instrument', after: at.sub || at.instrumentId, kind: 'added' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    } else if (bt && !at) {
      const bLabel = getExtraTrackLabel(bt);
      const nd = diffNotesForTrack(id, bLabel, bt.role, bt.notes ?? [], [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      tracksRemoved++;
      notesRemoved += nd.counts.removed;
      tracks.push({
        trackKey: id,
        trackName: bLabel,
        role: bt.role,
        status: 'removed',
        metaChanges: [{ label: 'Instrument', before: bt.sub || bt.instrumentId, kind: 'removed' }],
        noteCounts: nd.counts,
        noteChanges: nd.items,
      });
    } else if (bt && at) {
      const aLabel = getExtraTrackLabel(at);
      const metaChanges: FieldDiffItem[] = [];
      diffScalar(metaChanges, 'Name', (bt.name ?? '').trim(), (at.name ?? '').trim());
      diffScalar(metaChanges, 'Instrument', bt.sub || bt.instrumentId, at.sub || at.instrumentId);
      const bDefaultClef = getInstrumentById(bt.instrumentId, bt.role).clef ?? (bt.role === 'bass' ? 'bass' : 'treble');
      const aDefaultClef = getInstrumentById(at.instrumentId, at.role).clef ?? (at.role === 'bass' ? 'bass' : 'treble');
      diffScalar(metaChanges, 'Clef', bt.clef ?? bDefaultClef, at.clef ?? aDefaultClef);
      diffScalar(metaChanges, 'Volume', Math.round((bt.volume ?? 0.72) * 100), Math.round((at.volume ?? 0.72) * 100), (v) => `${v}%`);
      diffScalar(metaChanges, 'Muted', bt.muted, at.muted, (v) => (v ? 'muted' : 'active'));
      diffScalar(metaChanges, 'Solo', bt.solo, at.solo, (v) => (v ? 'solo' : 'off'));
      const sd = diffSynthPatches(bt.synth, at.synth);
      const extraDefaultRev = at.synth?.macros?.space ?? bt.synth?.macros?.space ?? 24;
      const md = diffMixers(bt.mixer, at.mixer, extraDefaultRev);
      const ad = diffArps(bt.arp, at.arp);
      fxChanged += sd.length + md.length + ad.length;
      metaChanges.push(...sd, ...md, ...ad);

      const nd = diffNotesForTrack(id, aLabel, at.role, bt.notes ?? [], at.notes ?? [], prev.keyMode, next.keyMode, prevCtx, nextCtx);
      notesAdded += nd.counts.added;
      notesRemoved += nd.counts.removed;
      notesModified += nd.counts.modified;

      if (metaChanges.length > 0 || nd.items.length > 0) {
        tracksModified++;
        tracks.push({
          trackKey: id,
          trackName: aLabel,
          role: at.role,
          status: 'modified',
          metaChanges,
          noteCounts: nd.counts,
          noteChanges: nd.items,
        });
      }
    }
  }

  const masterChanges = diffMaster(prev.master, next.master);
  fxChanged += masterChanges.length;

  const otherChanges: FieldDiffItem[] = [];
  const padKeys = new Set([...Object.keys(prev.drumPads ?? {}), ...Object.keys(next.drumPads ?? {})]);
  for (const k of padKeys) {
    const midi = Number(k);
    const bp = prev.drumPads?.[midi];
    const ap = next.drumPads?.[midi];
    if (!isSameDrumPad(bp, ap)) {
      const dName = DRUM_NAME_BY_MIDI.get(midi) ?? `Drum ${midi}`;
      otherChanges.push({ label: `${dName} Pad`, before: bp ? 'edited' : 'default', after: ap ? 'edited' : 'default', kind: 'modified' });
      fxChanged++;
    }
  }
  if (JSON.stringify(prev.automations ?? []) !== JSON.stringify(next.automations ?? [])) {
    const bc = (prev.automations ?? []).length;
    const ac = (next.automations ?? []).length;
    otherChanges.push({ label: 'Automations', before: `${bc} lane${bc === 1 ? '' : 's'}`, after: `${ac} lane${ac === 1 ? '' : 's'}`, kind: 'modified' });
    fxChanged++;
  }

  const totalChangeCount =
    Math.abs(barDelta) +
    settings.length +
    structure.length +
    chords.length +
    notesAdded +
    notesRemoved +
    notesModified +
    tracksAdded +
    tracksRemoved +
    tracks.reduce((acc, t) => acc + t.metaChanges.length, 0) +
    masterChanges.length +
    otherChanges.length;

  const partial: ProjectDiff = {
    isInitial: false,
    isEmpty: totalChangeCount === 0,
    totalChangeCount,
    headline: '',
    suggestedNote: '',
    bars: { from: prevBars, to: nextBars, delta: barDelta, addedBars, removedBars },
    settings,
    structure,
    chords,
    tracks,
    masterChanges,
    otherChanges,
    counts: {
      barsAdded: addedBars.length,
      barsRemoved: removedBars.length,
      notesAdded,
      notesRemoved,
      notesModified,
      chordsChanged: chords.length,
      settingsChanged: settings.length,
      structureChanged: structure.length,
      tracksAdded,
      tracksRemoved,
      tracksModified,
      fxChanged,
    },
  };

  partial.headline = formatDiffSummaryLine(partial);
  partial.suggestedNote = formatChangeNoteSuggestion(partial);
  return partial;
}

export function formatDiffSummaryLine(diff: ProjectDiff): string {
  if (diff.isInitial) return diff.headline;
  if (diff.isEmpty) return 'No changes';

  const parts: string[] = [];
  if (diff.bars.delta > 0) parts.push(`+${diff.bars.delta} bar${diff.bars.delta === 1 ? '' : 's'} (${formatBarRanges(diff.bars.addedBars)})`);
  else if (diff.bars.delta < 0) parts.push(`−${Math.abs(diff.bars.delta)} bar${Math.abs(diff.bars.delta) === 1 ? '' : 's'} (${formatBarRanges(diff.bars.removedBars)})`);

  if (diff.counts.notesAdded > 0) parts.push(`+${diff.counts.notesAdded} note${diff.counts.notesAdded === 1 ? '' : 's'}`);
  if (diff.counts.notesRemoved > 0) parts.push(`−${diff.counts.notesRemoved} note${diff.counts.notesRemoved === 1 ? '' : 's'}`);
  if (diff.counts.notesModified > 0) parts.push(`${diff.counts.notesModified} changed`);

  if (diff.counts.chordsChanged > 0) parts.push(`${diff.counts.chordsChanged} chord${diff.counts.chordsChanged === 1 ? '' : 's'}`);
  if (diff.counts.tracksAdded > 0) parts.push(`+${diff.counts.tracksAdded} track${diff.counts.tracksAdded === 1 ? '' : 's'}`);
  if (diff.counts.tracksRemoved > 0) parts.push(`−${diff.counts.tracksRemoved} track${diff.counts.tracksRemoved === 1 ? '' : 's'}`);

  const bpmItem = diff.settings.find((s) => s.label === 'Tempo');
  if (bpmItem) parts.push(`BPM ${bpmItem.before?.replace(' BPM', '')}→${bpmItem.after?.replace(' BPM', '')}`);
  const keyItem = diff.settings.find((s) => s.label === 'Key');
  if (keyItem) parts.push(`Key ${keyItem.after}`);
  const tsItem = diff.settings.find((s) => s.label === 'Time Sig');
  if (tsItem) parts.push(`${tsItem.after}`);

  if (parts.length === 0) {
    if (diff.counts.settingsChanged > 0) parts.push(`${diff.counts.settingsChanged} setting${diff.counts.settingsChanged === 1 ? '' : 's'}`);
    if (diff.counts.structureChanged > 0) parts.push(`${diff.counts.structureChanged} mark${diff.counts.structureChanged === 1 ? '' : 's'}`);
    if (diff.counts.fxChanged > 0) parts.push(`${diff.counts.fxChanged} sound/FX tweak${diff.counts.fxChanged === 1 ? '' : 's'}`);
  }

  return parts.join(' · ') || `${diff.totalChangeCount} change${diff.totalChangeCount === 1 ? '' : 's'}`;
}

export function formatChangeNoteSuggestion(diff: ProjectDiff): string {
  if (diff.isInitial) return diff.suggestedNote;
  if (diff.isEmpty) return 'No changes';

  const bits: string[] = [];
  if (diff.bars.delta > 0) bits.push(`Added ${formatBarRanges(diff.bars.addedBars)}`);
  else if (diff.bars.delta < 0) bits.push(`Removed ${formatBarRanges(diff.bars.removedBars)}`);

  const bpmItem = diff.settings.find((s) => s.label === 'Tempo');
  if (bpmItem) bits.push(`Tempo ${bpmItem.before?.replace(' BPM', '')}→${bpmItem.after?.replace(' BPM', '')}`);
  const keyItem = diff.settings.find((s) => s.label === 'Key');
  if (keyItem) bits.push(`Key ${keyItem.before}→${keyItem.after}`);
  const tsItem = diff.settings.find((s) => s.label === 'Time Sig');
  if (tsItem) bits.push(`Meter ${tsItem.before}→${tsItem.after}`);

  if (diff.counts.tracksAdded > 0) {
    const names = diff.tracks.filter((t) => t.status === 'added').map((t) => t.trackName);
    bits.push(`Added track ${names.join(', ')}`);
  }
  if (diff.counts.tracksRemoved > 0) {
    const names = diff.tracks.filter((t) => t.status === 'removed').map((t) => t.trackName);
    bits.push(`Removed track ${names.join(', ')}`);
  }

  for (const t of diff.tracks) {
    if (t.status !== 'modified') continue;
    const totalN = t.noteCounts.added + t.noteCounts.removed + t.noteCounts.modified;
    if (totalN > 0) {
      const sub: string[] = [];
      if (t.noteCounts.added) sub.push(`+${t.noteCounts.added}`);
      if (t.noteCounts.removed) sub.push(`−${t.noteCounts.removed}`);
      if (t.noteCounts.modified) sub.push(`~${t.noteCounts.modified}`);
      bits.push(`${t.trackName} (${sub.join('/')})`);
    } else if (t.metaChanges.length > 0) {
      bits.push(`${t.trackName} ${t.metaChanges[0].label.toLowerCase()}`);
    }
  }

  if (diff.counts.chordsChanged > 0) {
    bits.push(`${diff.counts.chordsChanged} chord${diff.counts.chordsChanged === 1 ? '' : 's'} updated`);
  }
  if (diff.counts.structureChanged > 0 && bits.length < 3) {
    bits.push(`${diff.counts.structureChanged} score mark${diff.counts.structureChanged === 1 ? '' : 's'}`);
  }
  if (bits.length === 0 && diff.counts.fxChanged > 0) {
    bits.push(`Updated sound/FX (${diff.counts.fxChanged})`);
  }
  if (bits.length === 0 && diff.counts.settingsChanged > 0) {
    bits.push(diff.settings.map((s) => `${s.label}: ${s.after}`).slice(0, 2).join(', '));
  }

  return bits.join(', ').slice(0, 160) || 'Updated composition';
}

export function getBarDurationSummary(p: SerializedProject, bar: number): number {
  return getBarDurationTicks(bar, getMeterCtx(p));
}
